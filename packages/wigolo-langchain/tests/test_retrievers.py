"""Unit tests for WigoloSearchRetriever."""

from __future__ import annotations

import json
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from langchain_core.documents import Document

from wigolo_langchain.retrievers import WigoloSearchRetriever
from wigolo_langchain.client import WigoloMcpClient


def _make_search_result(
    title: str = "Test",
    url: str = "https://example.com",
    snippet: str = "A snippet",
    markdown_content: str = "# Content",
    relevance_score: float = 0.9,
) -> dict:
    return {
        "title": title,
        "url": url,
        "snippet": snippet,
        "markdown_content": markdown_content,
        "relevance_score": relevance_score,
    }


def _make_search_output(results: list[dict] | None = None, query: str = "test") -> dict:
    return {
        "results": [_make_search_result()] if results is None else results,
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


class TestWigoloSearchRetrieverConfig:
    """Test retriever configuration."""

    def test_default_max_results(self):
        retriever = WigoloSearchRetriever(client=MagicMock())
        assert retriever.max_results == 5

    def test_custom_max_results(self):
        retriever = WigoloSearchRetriever(client=MagicMock(), max_results=10)
        assert retriever.max_results == 10

    def test_domain_filtering(self):
        retriever = WigoloSearchRetriever(
            client=MagicMock(),
            include_domains=["docs.python.org"],
        )
        assert retriever.include_domains == ["docs.python.org"]

    def test_category_filter(self):
        retriever = WigoloSearchRetriever(client=MagicMock(), category="code")
        assert retriever.category == "code"

    def test_read_rejects_values_outside_zero_to_three(self):
        # WHY: wigolo refuses read outside 0..3; a bad value should fail when the
        # retriever is built, not on every later query.
        # read=True (a straight rename of include_content=True) would otherwise
        # slip through as 1 page.
        for bad in (-1, 4, True, "2"):
            with pytest.raises(ValueError):
                WigoloSearchRetriever(client=MagicMock(), read=bad)


    def test_refuses_include_content_instead_of_ignoring_it(self):
        # WHY: unknown fields are ignored, so include_content=False (asking for
        # snippets) would quietly read three pages. Refusing it names read.
        for old in (True, False):
            with pytest.raises(ValueError, match="use read"):
                WigoloSearchRetriever(client=MagicMock(), include_content=old)

class TestWigoloSearchRetrieverRead:
    """The retriever asks wigolo to read result pages with read, not include_content."""

    @pytest.mark.asyncio
    async def test_sends_read_three_by_default_and_never_include_content(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output())

        await WigoloSearchRetriever(client=mock_client).ainvoke("q")

        params = mock_client.call_tool.call_args[0][1]
        # WHY: Documents are built from page markdown, and wigolo search reads no
        # pages unless asked. include_content is deprecated and goes away.
        assert params["read"] == 3
        assert "include_content" not in params

    @pytest.mark.asyncio
    @pytest.mark.parametrize("read", [0, 1, 2, 3])
    async def test_sends_the_read_value_it_is_given(self, read):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output())

        await WigoloSearchRetriever(client=mock_client, read=read).ainvoke("q")

        params = mock_client.call_tool.call_args[0][1]
        # WHY: read: 0 must reach wigolo as 0 (snippets only), not be dropped.
        assert params["read"] == read


class TestWigoloSearchRetrieverDocuments:
    """Test document retrieval."""

    @pytest.mark.asyncio
    async def test_get_relevant_documents_returns_documents(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output())

        retriever = WigoloSearchRetriever(client=mock_client)
        docs = await retriever.ainvoke("test query")

        assert len(docs) == 1
        assert isinstance(docs[0], Document)

    @pytest.mark.asyncio
    async def test_document_page_content_uses_markdown(self):
        result = _make_search_result(markdown_content="# Hello World\nContent here.")
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output([result]))

        retriever = WigoloSearchRetriever(client=mock_client)
        docs = await retriever.ainvoke("test")

        assert docs[0].page_content == "# Hello World\nContent here."

    @pytest.mark.asyncio
    async def test_document_falls_back_to_snippet_when_no_content(self):
        result = _make_search_result(snippet="Just a snippet")
        result.pop("markdown_content")
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output([result]))

        retriever = WigoloSearchRetriever(client=mock_client)
        docs = await retriever.ainvoke("test")

        assert docs[0].page_content == "Just a snippet"

    @pytest.mark.asyncio
    async def test_document_metadata_includes_url_title_score(self):
        result = _make_search_result(
            title="My Title", url="https://example.com/page", relevance_score=0.85
        )
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output([result]))

        retriever = WigoloSearchRetriever(client=mock_client)
        docs = await retriever.ainvoke("test")

        assert docs[0].metadata["title"] == "My Title"
        assert docs[0].metadata["url"] == "https://example.com/page"
        assert docs[0].metadata["relevance_score"] == 0.85
        assert docs[0].metadata["source"] == "wigolo"

    @pytest.mark.asyncio
    async def test_passes_search_parameters_to_client(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output())

        retriever = WigoloSearchRetriever(
            client=mock_client,
            max_results=3,
            include_domains=["react.dev"],
            category="docs",
        )
        await retriever.ainvoke("react hooks")

        call_args = mock_client.call_tool.call_args
        assert call_args[0][0] == "search"
        params = call_args[0][1]
        assert params["query"] == "react hooks"
        assert params["max_results"] == 3
        assert params["include_domains"] == ["react.dev"]
        assert params["category"] == "docs"

    @pytest.mark.asyncio
    async def test_empty_results_returns_empty_list(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output([]))

        retriever = WigoloSearchRetriever(client=mock_client)
        docs = await retriever.ainvoke("empty query")

        assert docs == []

    @pytest.mark.asyncio
    async def test_error_response_returns_empty_list(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(
            return_value={"error": "No results", "results": [], "query": "test", "engines_used": [], "total_time_ms": 0}
        )

        retriever = WigoloSearchRetriever(client=mock_client)
        docs = await retriever.ainvoke("test")

        assert docs == []

    @pytest.mark.asyncio
    async def test_multiple_results_all_converted(self):
        results = [
            _make_search_result(title=f"Result {i}", url=f"https://example.com/{i}")
            for i in range(5)
        ]
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output(results))

        retriever = WigoloSearchRetriever(client=mock_client)
        docs = await retriever.ainvoke("test")

        assert len(docs) == 5
        for i, doc in enumerate(docs):
            assert doc.metadata["title"] == f"Result {i}"


class TestWigoloSearchRetrieverPageText:
    """Read pages come back as page text, unread ones as snippets (#858)."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize("read", [1, 2, 3])
    async def test_read_n_gives_page_text_for_the_first_n_documents_and_snippets_after(self, read):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(side_effect=lambda _tool, params: _server_search(params))

        docs = await WigoloSearchRetriever(client=mock_client, read=read).ainvoke("q")

        # WHY: retrieval is what these Documents are for. wigolo reads the top
        # pages but returns their text only when asked, so without that ask
        # every Document held a one-line snippet even after a page read.
        pages = [f"# Page {i}\nThe full text of page {i}." for i in range(read)]
        snippets = [f"Snippet {i}." for i in range(read, 5)]
        assert [d.page_content for d in docs] == pages + snippets

    @pytest.mark.asyncio
    async def test_read_zero_gives_snippets_and_asks_for_no_page_reads(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(side_effect=lambda _tool, params: _server_search(params))

        docs = await WigoloSearchRetriever(client=mock_client, read=0).ainvoke("q")

        params = mock_client.call_tool.call_args[0][1]
        # WHY: read: 0 is the fast, snippet-only call; there is no page text to
        # ask for, and the request must not ask wigolo to read any page.
        assert params["read"] == 0
        assert not params.get("include_full_markdown")
        assert [d.page_content for d in docs] == [f"Snippet {i}." for i in range(5)]


class TestWigoloSearchRetrieverPageTextBudget:
    """Every read page gets page text within wigolo's shared budget (#858)."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize("breaks", [True, False], ids=["paragraphs", "one_block"])
    @pytest.mark.parametrize("read", [1, 2, 3])
    async def test_long_pages_each_come_back_as_marked_page_text(self, read, breaks):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(
            side_effect=lambda _tool, params: _budget_server_search(params, breaks=breaks)
        )

        docs = await WigoloSearchRetriever(client=mock_client, read=read).ainvoke("q")

        # WHY: wigolo shares 50,000 characters of page text across the pages it
        # reads. Without a per-page cap, two long pages took 30,000 and 20,000
        # (the second cut mid-text, unmarked) and the third read page came back
        # as a snippet, so the default read: 3 gave text for two pages at most.
        # A page with no paragraph to cut on fills the whole cap plus the
        # marker, so three capped pages must still fit the budget.
        read_docs = docs[:read]
        assert [d.metadata["content"] for d in read_docs] == ["page"] * read
        for i, d in enumerate(read_docs):
            assert d.page_content.startswith(f"Page {i} paragraph 0.")
            # At read: 1 the one page keeps all the text wigolo reads of it.
            if read == 1:
                assert len(d.page_content) == _SERVER_PAGE_MAX_CHARS
            else:
                assert d.page_content.endswith(_TRUNC_MARKER)
                assert len(d.page_content) > 10_000
            assert "content_truncated" not in d.metadata
        assert sum(len(d.page_content) for d in read_docs) <= _SERVER_TOTAL_BUDGET
        assert [d.page_content for d in docs[read:]] == [f"Snippet {i}." for i in range(read, 5)]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("read", [1, 2, 3])
    async def test_the_page_cap_fits_the_server_budget_at_every_read(self, read):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output())

        await WigoloSearchRetriever(client=mock_client, read=read).ainvoke("q")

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

        docs = await WigoloSearchRetriever(client=mock_client, read=read).ainvoke("q")

        # WHY: a fixed 16,000 cap cut long pages at read: 1 and 2 that the
        # budget would give in full: at read: 2 a page was cut near 16,000 with
        # about half the budget unused.
        for d in docs[:read]:
            assert len(d.page_content) >= at_least


class TestWigoloSearchRetrieverPageTextMetadata:
    """Document metadata says which Documents hold page text (#858)."""

    @pytest.mark.asyncio
    async def test_a_timed_out_read_is_marked_as_a_snippet_not_a_page(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(
            side_effect=lambda _tool, params: _budget_server_search(params, timed_out=(1,))
        )

        docs = await WigoloSearchRetriever(client=mock_client, read=3).ainvoke("q")

        # WHY: on a timed-out read wigolo puts the snippet where the page text
        # goes. Without the flags that Document looks like a read page, and a
        # caller cannot tell page text from a one-line snippet.
        assert [d.metadata["content"] for d in docs] == ["page", "snippet", "page", "snippet", "snippet"]
        assert docs[1].page_content == "Snippet 1."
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

        docs = await WigoloSearchRetriever(client=mock_client, read=2).ainvoke("q")

        # WHY: a page wigolo read but had no budget left for keeps its snippet;
        # content_truncated tells the caller the page text was cut or dropped.
        assert [(d.metadata["content"], d.metadata["content_truncated"]) for d in docs] == [
            ("page", True), ("snippet", True),
        ]
        assert docs[1].page_content == "Snippet B."

    @pytest.mark.asyncio
    async def test_read_zero_documents_are_marked_as_snippets(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(side_effect=lambda _tool, params: _budget_server_search(params))

        docs = await WigoloSearchRetriever(client=mock_client, read=0).ainvoke("q")

        params = mock_client.call_tool.call_args[0][1]
        assert "max_content_chars" not in params
        assert [d.metadata["content"] for d in docs] == ["snippet"] * 5
