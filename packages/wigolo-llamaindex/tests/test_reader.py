"""Unit tests for WigoloWebReader and WigoloSearchReader."""

from __future__ import annotations

import json
from typing import Iterator
from unittest.mock import AsyncMock, MagicMock

import pytest
from llama_index.core.schema import Document

from wigolo_llamaindex.reader import WigoloWebReader, WigoloSearchReader
from wigolo_llamaindex.client import WigoloMcpClient


def _make_fetch_result(
    url: str = "https://example.com",
    title: str = "Example",
    markdown: str = "# Example\nContent here.",
    error: str | None = None,
) -> dict:
    return {
        "url": url,
        "title": title,
        "markdown": markdown,
        "metadata": {"description": "A page", "author": "Author"},
        "links": ["https://example.com/other"],
        "images": [],
        "cached": False,
        **({"error": error} if error else {}),
    }


def _make_search_result(n: int = 2, query: str = "test") -> dict:
    return {
        "results": [
            {
                "title": f"Result {i}",
                "url": f"https://example.com/r{i}",
                "snippet": f"Snippet for result {i}",
                "markdown_content": f"# Result {i}\nDetailed content.",
                "relevance_score": 0.9 - i * 0.1,
            }
            for i in range(n)
        ],
        "query": query,
        "engines_used": ["duckduckgo"],
        "total_time_ms": 500,
    }


def _server_search(params: dict) -> dict:
    """Search reply shaped by wigolo's own rule: of five results, only the top
    `read` pages are read, and their text is returned only when the call asks
    for include_full_markdown. Every other result carries its snippet alone."""
    read = params.get("read", 0)
    full = params.get("include_full_markdown") is True
    results = []
    for i in range(5):
        r = {
            "title": f"Result {i}",
            "url": f"https://example.com/r{i}",
            "snippet": f"Snippet {i}.",
            "relevance_score": 0.9 - i * 0.1,
        }
        if full and i < read:
            r["markdown_content"] = f"# Page {i}\nThe full text of page {i}."
        results.append(r)
    return {"results": results, "query": params["query"]}


# wigolo's page-text rules, as in src/search/content-fetch.ts and truncate.ts.
_SERVER_PAGE_MAX_CHARS = 30_000
_SERVER_TOTAL_BUDGET = 50_000
_TRUNC_MARKER = "\n\n[... content truncated]"


def _smart_truncate(text: str, max_chars: int) -> str:
    if len(text) <= max_chars:
        return text
    head = text[:max_chars]
    last_break = max(head.rfind("\n\n"), head.rfind("\n#"))
    if last_break > max_chars * 0.7:
        return head[:last_break] + _TRUNC_MARKER
    return head + _TRUNC_MARKER


def _long_page(i: int, breaks: bool) -> str:
    # About 40,000 characters: in paragraphs like a long encyclopedia page, or
    # one unbroken block like a long table, where no paragraph cut is found.
    sep = "\n\n" if breaks else " | "
    return sep.join(f"Page {i} paragraph {p}. " + "x" * 980 for p in range(40))


def _budget_server_search(
    params: dict, timed_out: tuple[int, ...] = (), breaks: bool = True
) -> dict:
    """Search reply that applies wigolo's page-text limits: each read page is cut
    to 30,000 characters, then to max_content_chars on a paragraph with a marker
    when asked, then all read pages share one 50,000-character budget. A read
    that times out carries its snippet as page text, flagged."""
    read = params.get("read", 0)
    full = params.get("include_full_markdown") is True
    per_page = params.get("max_content_chars")
    used = 0
    results = []
    for i in range(5):
        r = {
            "title": f"Result {i}",
            "url": f"https://example.com/r{i}",
            "snippet": f"Snippet {i}.",
            "relevance_score": 0.9 - i * 0.1,
        }
        results.append(r)
        if not full or i >= read:
            continue
        if i in timed_out:
            r["fetch_failed"] = "timeout"
            r["markdown_content"] = r["snippet"]
            r["content_from_snippet"] = True
            continue
        text = _long_page(i, breaks)[:_SERVER_PAGE_MAX_CHARS]
        if per_page is not None:
            text = _smart_truncate(text, per_page)
        if used >= _SERVER_TOTAL_BUDGET:
            r["content_truncated"] = True
            continue
        if len(text) > _SERVER_TOTAL_BUDGET - used:
            text = text[: _SERVER_TOTAL_BUDGET - used]
            r["content_truncated"] = True
        used += len(text)
        r["markdown_content"] = text
    return {"results": results, "query": params["query"]}


class TestWigoloWebReaderConfig:
    """Test web reader configuration."""

    def test_creates_with_client(self):
        reader = WigoloWebReader(client=MagicMock())
        assert reader is not None

    def test_default_render_js(self):
        reader = WigoloWebReader(client=MagicMock())
        assert reader.render_js == "auto"

    def test_custom_render_js(self):
        reader = WigoloWebReader(client=MagicMock(), render_js="always")
        assert reader.render_js == "always"


class TestWigoloWebReaderLoadData:
    """Test load_data for fetching URLs."""

    @pytest.mark.asyncio
    async def test_load_single_url_returns_document(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_fetch_result())

        reader = WigoloWebReader(client=mock_client)
        docs = await reader.aload_data(urls=["https://example.com"])

        assert len(docs) == 1
        assert isinstance(docs[0], Document)

    @pytest.mark.asyncio
    async def test_document_text_is_markdown_content(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(
            return_value=_make_fetch_result(markdown="# Hello\nWorld")
        )

        reader = WigoloWebReader(client=mock_client)
        docs = await reader.aload_data(urls=["https://example.com"])

        assert docs[0].text == "# Hello\nWorld"

    @pytest.mark.asyncio
    async def test_document_metadata_includes_url_and_title(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(
            return_value=_make_fetch_result(url="https://test.com", title="Test Page")
        )

        reader = WigoloWebReader(client=mock_client)
        docs = await reader.aload_data(urls=["https://test.com"])

        assert docs[0].metadata["url"] == "https://test.com"
        assert docs[0].metadata["title"] == "Test Page"
        assert docs[0].metadata["source"] == "wigolo"

    @pytest.mark.asyncio
    async def test_load_multiple_urls(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        results = [
            _make_fetch_result(url=f"https://example.com/{i}", title=f"Page {i}")
            for i in range(3)
        ]
        mock_client.call_tool = AsyncMock(side_effect=results)

        reader = WigoloWebReader(client=mock_client)
        docs = await reader.aload_data(urls=[f"https://example.com/{i}" for i in range(3)])

        assert len(docs) == 3
        for i, doc in enumerate(docs):
            assert doc.metadata["title"] == f"Page {i}"

    @pytest.mark.asyncio
    async def test_skips_urls_with_errors(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(side_effect=[
            _make_fetch_result(url="https://good.com", markdown="Good content"),
            _make_fetch_result(url="https://bad.com", markdown="", error="Connection refused"),
            _make_fetch_result(url="https://also-good.com", markdown="More content"),
        ])

        reader = WigoloWebReader(client=mock_client)
        docs = await reader.aload_data(urls=[
            "https://good.com", "https://bad.com", "https://also-good.com"
        ])

        assert len(docs) == 2
        assert docs[0].metadata["url"] == "https://good.com"
        assert docs[1].metadata["url"] == "https://also-good.com"

    @pytest.mark.asyncio
    async def test_skips_urls_with_empty_markdown(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(
            return_value=_make_fetch_result(markdown="")
        )

        reader = WigoloWebReader(client=mock_client)
        docs = await reader.aload_data(urls=["https://empty.com"])

        assert len(docs) == 0

    @pytest.mark.asyncio
    async def test_handles_client_exception_gracefully(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(side_effect=Exception("Network error"))

        reader = WigoloWebReader(client=mock_client)
        docs = await reader.aload_data(urls=["https://example.com"])

        assert len(docs) == 0

    @pytest.mark.asyncio
    async def test_empty_urls_returns_empty_list(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        reader = WigoloWebReader(client=mock_client)
        docs = await reader.aload_data(urls=[])

        assert docs == []
        mock_client.call_tool.assert_not_called()

    @pytest.mark.asyncio
    async def test_passes_section_parameter(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_fetch_result())

        reader = WigoloWebReader(client=mock_client, section="API Reference")
        await reader.aload_data(urls=["https://docs.example.com"])

        call_args = mock_client.call_tool.call_args[0]
        assert call_args[1]["section"] == "API Reference"

    @pytest.mark.asyncio
    async def test_passes_render_js_parameter(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_fetch_result())

        reader = WigoloWebReader(client=mock_client, render_js="always")
        await reader.aload_data(urls=["https://spa.example.com"])

        call_args = mock_client.call_tool.call_args[0]
        assert call_args[1]["render_js"] == "always"

    @pytest.mark.asyncio
    async def test_document_metadata_includes_page_metadata(self):
        result = _make_fetch_result()
        result["metadata"] = {"description": "Test desc", "author": "Jane", "date": "2025-01-01"}
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=result)

        reader = WigoloWebReader(client=mock_client)
        docs = await reader.aload_data(urls=["https://example.com"])

        assert docs[0].metadata["description"] == "Test desc"
        assert docs[0].metadata["author"] == "Jane"


class TestWigoloSearchReaderConfig:
    """Test search reader configuration."""

    def test_creates_with_client(self):
        reader = WigoloSearchReader(client=MagicMock())
        assert reader is not None

    def test_default_max_results(self):
        reader = WigoloSearchReader(client=MagicMock())
        assert reader.max_results == 5

    @pytest.mark.parametrize("bad", [-1, 4, True, "2"])
    def test_read_rejects_anything_but_a_whole_number_from_zero_to_three(self, bad):
        # WHY: wigolo refuses read outside 0..3. read=True (a straight rename of
        # include_content=True) would otherwise slip through as 1 page.
        with pytest.raises(ValueError):
            WigoloSearchReader(client=MagicMock(), read=bad)

    @pytest.mark.parametrize("old", [True, False])
    def test_refuses_include_content_with_an_error_that_names_read(self, old):
        # WHY: include_content was replaced by read. A caller upgrading should be
        # told what to pass instead, not just that the keyword is unknown.
        with pytest.raises(TypeError, match="use read"):
            WigoloSearchReader(client=MagicMock(), include_content=old)

    def test_still_refuses_other_unknown_keywords(self):
        # WHY: catching include_content must not make the reader swallow typos.
        with pytest.raises(TypeError, match="max_result"):
            WigoloSearchReader(client=MagicMock(), max_result=3)


class TestWigoloSearchReaderRead:
    """The reader asks wigolo to read result pages with read, not include_content."""

    @pytest.mark.asyncio
    async def test_sends_read_three_by_default_and_never_include_content(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_result())

        await WigoloSearchReader(client=mock_client).aload_data(query="q")

        params = mock_client.call_tool.call_args[0][1]
        # WHY: Documents are built from page markdown, and wigolo search reads no
        # pages unless asked. include_content is deprecated and goes away.
        assert params["read"] == 3
        assert "include_content" not in params

    @pytest.mark.asyncio
    @pytest.mark.parametrize("read", [0, 1, 2, 3])
    async def test_sends_the_read_value_it_is_given(self, read):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_result())

        await WigoloSearchReader(client=mock_client, read=read).aload_data(query="q")

        params = mock_client.call_tool.call_args[0][1]
        # WHY: read: 0 must reach wigolo as 0 (snippets only), not be dropped.
        assert params["read"] == read


class TestWigoloSearchReaderLoadData:
    """Test load_data for searching."""

    @pytest.mark.asyncio
    async def test_load_data_returns_documents(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_result(2))

        reader = WigoloSearchReader(client=mock_client)
        docs = await reader.aload_data(query="test query")

        assert len(docs) == 2
        for doc in docs:
            assert isinstance(doc, Document)

    @pytest.mark.asyncio
    async def test_document_text_uses_markdown_content(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_result(1))

        reader = WigoloSearchReader(client=mock_client)
        docs = await reader.aload_data(query="test")

        assert "# Result 0" in docs[0].text

    @pytest.mark.asyncio
    async def test_document_falls_back_to_snippet(self):
        result = _make_search_result(1)
        result["results"][0].pop("markdown_content")
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=result)

        reader = WigoloSearchReader(client=mock_client)
        docs = await reader.aload_data(query="test")

        assert docs[0].text == "Snippet for result 0"

    @pytest.mark.asyncio
    async def test_document_metadata_has_url_title_score(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_result(1))

        reader = WigoloSearchReader(client=mock_client)
        docs = await reader.aload_data(query="test")

        assert "url" in docs[0].metadata
        assert "title" in docs[0].metadata
        assert "relevance_score" in docs[0].metadata
        assert docs[0].metadata["source"] == "wigolo"

    @pytest.mark.asyncio
    async def test_passes_search_parameters(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_result())

        reader = WigoloSearchReader(
            client=mock_client,
            max_results=3,
            include_domains=["react.dev"],
            category="docs",
        )
        await reader.aload_data(query="react hooks")

        call_args = mock_client.call_tool.call_args[0]
        assert call_args[0] == "search"
        params = call_args[1]
        assert params["query"] == "react hooks"
        assert params["max_results"] == 3
        assert params["include_domains"] == ["react.dev"]

    @pytest.mark.asyncio
    async def test_empty_results_returns_empty_list(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_result(0))

        reader = WigoloSearchReader(client=mock_client)
        docs = await reader.aload_data(query="nothing here")

        assert docs == []

    @pytest.mark.asyncio
    async def test_error_response_returns_empty_list(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(side_effect=Exception("Search failed"))

        reader = WigoloSearchReader(client=mock_client)
        docs = await reader.aload_data(query="test")

        assert docs == []


class TestWigoloSearchReaderPageText:
    """Read pages come back as page text, unread ones as snippets (#858)."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize("read", [1, 2, 3])
    async def test_read_n_gives_page_text_for_the_first_n_documents_and_snippets_after(self, read):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(side_effect=lambda _tool, params: _server_search(params))

        docs = await WigoloSearchReader(client=mock_client, read=read).aload_data(query="q")

        # WHY: retrieval is what these Documents are for. wigolo reads the top
        # pages but returns their text only when asked, so without that ask
        # every Document held a one-line snippet even after a page read.
        pages = [f"# Page {i}\nThe full text of page {i}." for i in range(read)]
        snippets = [f"Snippet {i}." for i in range(read, 5)]
        assert [d.text for d in docs] == pages + snippets

    @pytest.mark.asyncio
    async def test_read_zero_gives_snippets_and_asks_for_no_page_reads(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(side_effect=lambda _tool, params: _server_search(params))

        docs = await WigoloSearchReader(client=mock_client, read=0).aload_data(query="q")

        params = mock_client.call_tool.call_args[0][1]
        # WHY: read: 0 is the fast, snippet-only call; there is no page text to
        # ask for, and the request must not ask wigolo to read any page.
        assert params["read"] == 0
        assert not params.get("include_full_markdown")
        assert [d.text for d in docs] == [f"Snippet {i}." for i in range(5)]


class TestWigoloSearchReaderPageTextBudget:
    """Every read page gets page text within wigolo's shared budget (#858)."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize("breaks", [True, False], ids=["paragraphs", "one_block"])
    @pytest.mark.parametrize("read", [1, 2, 3])
    async def test_long_pages_each_come_back_as_marked_page_text(self, read, breaks):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(
            side_effect=lambda _tool, params: _budget_server_search(params, breaks=breaks)
        )

        docs = await WigoloSearchReader(client=mock_client, read=read).aload_data(query="q")

        # WHY: wigolo shares 50,000 characters of page text across the pages it
        # reads. Without a per-page cap, two long pages took 30,000 and 20,000
        # (the second cut mid-text, unmarked) and the third read page came back
        # as a snippet, so the default read: 3 gave text for two pages at most.
        # A page with no paragraph to cut on fills the whole cap plus the
        # marker, so three capped pages must still fit the budget.
        read_docs = docs[:read]
        assert [d.metadata["content"] for d in read_docs] == ["page"] * read
        for i, d in enumerate(read_docs):
            assert d.text.startswith(f"Page {i} paragraph 0.")
            # At read: 1 the one page keeps all the text wigolo reads of it.
            if read == 1:
                assert len(d.text) == _SERVER_PAGE_MAX_CHARS
            else:
                assert d.text.endswith(_TRUNC_MARKER)
                assert len(d.text) > 10_000
            assert "content_truncated" not in d.metadata
        assert sum(len(d.text) for d in read_docs) <= _SERVER_TOTAL_BUDGET
        assert [d.text for d in docs[read:]] == [f"Snippet {i}." for i in range(read, 5)]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("read", [1, 2, 3])
    async def test_the_page_cap_fits_the_server_budget_at_every_read(self, read):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_result())

        await WigoloSearchReader(client=mock_client, read=read).aload_data(query="q")

        # WHY: a page with no paragraph to cut on comes back at the cap plus the
        # marker. If read such pages overrun the 50,000 budget, the last one is
        # cut mid-text or dropped to its snippet. A cap above 30,000 asks for
        # more than wigolo reads of any page.
        cap = mock_client.call_tool.call_args[0][1]["max_content_chars"]
        assert cap <= _SERVER_PAGE_MAX_CHARS
        assert read * (cap + len(_TRUNC_MARKER)) <= _SERVER_TOTAL_BUDGET

    @pytest.mark.asyncio
    @pytest.mark.parametrize("breaks", [True, False], ids=["paragraphs", "one_block"])
    @pytest.mark.parametrize(("read", "at_least"), [(1, 30_000), (2, 24_000), (3, 16_000)])
    async def test_a_long_page_is_not_cut_below_what_the_budget_allows(self, read, at_least, breaks):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(
            side_effect=lambda _tool, params: _budget_server_search(params, breaks=breaks)
        )

        docs = await WigoloSearchReader(client=mock_client, read=read).aload_data(query="q")

        # WHY: a fixed 16,000 cap cut long pages at read: 1 and 2 that the
        # budget would give in full: at read: 2 a page was cut near 16,000 with
        # about half the budget unused.
        for d in docs[:read]:
            assert len(d.text) >= at_least


class TestWigoloSearchReaderPageTextMetadata:
    """Document metadata says which Documents hold page text (#858)."""

    @pytest.mark.asyncio
    async def test_a_timed_out_read_is_marked_as_a_snippet_not_a_page(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(
            side_effect=lambda _tool, params: _budget_server_search(params, timed_out=(1,))
        )

        docs = await WigoloSearchReader(client=mock_client, read=3).aload_data(query="q")

        # WHY: on a timed-out read wigolo puts the snippet where the page text
        # goes. Without the flags that Document looks like a read page, and a
        # caller cannot tell page text from a one-line snippet.
        assert [d.metadata["content"] for d in docs] == ["page", "snippet", "page", "snippet", "snippet"]
        assert docs[1].text == "Snippet 1."
        assert docs[1].metadata["content_from_snippet"] is True
        assert docs[1].metadata["fetch_failed"] == "timeout"
        for d in [docs[0], docs[2], docs[3], docs[4]]:
            assert not set(d.metadata) & {"content_from_snippet", "fetch_failed", "content_truncated"}

    @pytest.mark.asyncio
    async def test_a_page_past_the_budget_is_marked_as_a_cut_snippet(self):
        results = [
            {"title": "A", "url": "https://example.com/a", "snippet": "Snippet A.",
             "markdown_content": "Page A, cut at the budget.", "content_truncated": True},
            {"title": "B", "url": "https://example.com/b", "snippet": "Snippet B.",
             "content_truncated": True},
        ]
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value={"results": results, "query": "q"})

        docs = await WigoloSearchReader(client=mock_client, read=2).aload_data(query="q")

        # WHY: a page wigolo read but had no budget left for keeps its snippet;
        # content_truncated tells the caller the page text was cut or dropped.
        assert [(d.metadata["content"], d.metadata["content_truncated"]) for d in docs] == [
            ("page", True), ("snippet", True),
        ]
        assert docs[1].text == "Snippet B."

    @pytest.mark.asyncio
    async def test_read_zero_documents_are_marked_as_snippets(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(side_effect=lambda _tool, params: _budget_server_search(params))

        docs = await WigoloSearchReader(client=mock_client, read=0).aload_data(query="q")

        params = mock_client.call_tool.call_args[0][1]
        assert "max_content_chars" not in params
        assert [d.metadata["content"] for d in docs] == ["snippet"] * 5
