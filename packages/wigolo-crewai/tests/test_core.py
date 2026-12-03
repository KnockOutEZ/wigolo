"""Unit tests for the crewai-free core. No crewai import here."""

from __future__ import annotations

import json

import pytest

from wigolo import WigoloAPIError

from wigolo_crewai import _core


# --- argument mapping: the SDK method is called with the mapped kwargs -------


def test_run_search_maps_args_and_returns_json(mock_client):
    out = _core.run_search(
        mock_client,
        "python asyncio",
        max_results=3,
        include_domains=["docs.python.org"],
        category="docs",
    )
    mock_client.search.assert_called_once()
    _, kwargs = mock_client.search.call_args
    assert kwargs["query"] == "python asyncio"
    assert kwargs["max_results"] == 3
    assert kwargs["include_domains"] == ["docs.python.org"]
    assert kwargs["category"] == "docs"
    # WHY: the tool contract is a JSON *string* so CrewAI can hand it to the LLM.
    parsed = json.loads(out)
    assert parsed["query"] == "test"
    assert parsed["results"][0]["url"] == "https://example.com"


def test_run_search_drops_none_so_sdk_defaults_apply(mock_client):
    _core.run_search(mock_client, "q")
    _, kwargs = mock_client.search.call_args
    # WHY: passing time_range=None would override the server default; it must be dropped.
    assert "time_range" not in kwargs
    assert "include_domains" not in kwargs


def test_run_search_reads_three_pages_by_default_and_never_sends_include_content(mock_client):
    _core.run_search(mock_client, "q")
    _, kwargs = mock_client.search.call_args
    # WHY: the tool promises extracted page content, and wigolo search reads no
    # pages unless asked. include_content is deprecated and goes away, so the
    # ask must be read: 3 (the most search reads), not include_content.
    assert kwargs["read"] == 3
    assert "include_content" not in kwargs


@pytest.mark.parametrize("old", [True, False])
def test_run_search_refuses_include_content_instead_of_forwarding_it(mock_client, old):
    # WHY: extra keywords pass straight through to the SDK, so the removed option
    # would still reach wigolo. Refusing it names read, which the caller needs.
    with pytest.raises(TypeError, match="use read"):
        _core.run_search(mock_client, "q", include_content=old)
    mock_client.search.assert_not_called()


@pytest.mark.parametrize("read", [0, 1, 2, 3])
def test_run_search_sends_the_read_value_it_is_given(mock_client, read):
    _core.run_search(mock_client, "q", read=read)
    _, kwargs = mock_client.search.call_args
    # WHY: read: 0 is how a caller asks for a fast, snippet-only search.
    assert kwargs["read"] == read


def test_run_search_read_is_a_parameter_the_sdk_accepts():
    from unittest.mock import create_autospec

    from wigolo import Client

    # WHY: a MagicMock accepts any keyword; the real SDK signature does not. A
    # misnamed parameter would raise TypeError inside the agent's tool call.
    client = create_autospec(Client, instance=True)
    client.search.return_value = {"results": []}
    _core.run_search(client, "q", read=2)
    _, kwargs = client.search.call_args
    assert kwargs["read"] == 2


def test_requires_an_sdk_new_enough_to_take_read():
    import re
    from pathlib import Path

    pyproject = (Path(__file__).resolve().parents[1] / "pyproject.toml").read_text()
    floor = re.search(r'^\s*"wigolo>=([\d.]+)",?\s*$', pyproject, re.MULTILINE)
    # WHY: SDK 0.3.5 and older have no read parameter; run_search would raise
    # TypeError inside the agent's tool call.
    assert floor is not None
    assert tuple(map(int, floor.group(1).split("."))) > (0, 3, 5)


def test_search_input_read_defaults_to_three_and_rejects_out_of_range():
    from pydantic import ValidationError

    from wigolo_crewai.types import SearchInput

    assert SearchInput(query="q").read == 3
    assert "include_content" not in SearchInput.model_fields
    # WHY: wigolo refuses read outside 0..3; the agent should hear it at the
    # schema, before a call is made.
    for bad in (-1, 4, True):
        with pytest.raises(ValidationError):
            SearchInput(query="q", read=bad)


def test_run_fetch_maps_args(mock_client):
    out = _core.run_fetch(
        mock_client, "https://example.com", render_js=True, section="Install"
    )
    _, kwargs = mock_client.fetch.call_args
    assert kwargs["url"] == "https://example.com"
    assert kwargs["render_js"] is True
    assert kwargs["section"] == "Install"
    assert json.loads(out)["title"] == "Example"


def test_run_research_maps_args(mock_client):
    out = _core.run_research(
        mock_client, "compare X vs Y", depth="comprehensive", max_sources=8
    )
    _, kwargs = mock_client.research.call_args
    assert kwargs["question"] == "compare X vs Y"
    assert kwargs["depth"] == "comprehensive"
    assert kwargs["max_sources"] == 8
    assert "brief" in json.loads(out)


def test_run_crawl_maps_args(mock_client):
    out = _core.run_crawl(
        mock_client, "https://docs.site", strategy="sitemap", max_pages=50
    )
    _, kwargs = mock_client.crawl.call_args
    assert kwargs["url"] == "https://docs.site"
    assert kwargs["strategy"] == "sitemap"
    assert kwargs["max_pages"] == 50
    assert json.loads(out)["count"] == 1


def test_run_extract_maps_args(mock_client):
    out = _core.run_extract(
        mock_client, "https://example.com", mode="tables"
    )
    _, kwargs = mock_client.extract.call_args
    assert kwargs["url"] == "https://example.com"
    assert kwargs["mode"] == "tables"
    assert "tables" in json.loads(out)


# --- error mapping: WigoloError becomes a clean string, not an exception -----


@pytest.mark.parametrize(
    "runner, method, args",
    [
        (_core.run_search, "search", ("q",)),
        (_core.run_fetch, "fetch", ("https://x",)),
        (_core.run_research, "research", ("q",)),
        (_core.run_crawl, "crawl", ("https://x",)),
        (_core.run_extract, "extract", ("https://x",)),
    ],
)
def test_wigolo_error_becomes_clean_json_string(mock_client, runner, method, args):
    getattr(mock_client, method).side_effect = WigoloAPIError(
        "boom", status=500
    )
    # WHY: an LLM tool must never raise into the agent loop; it returns an error string.
    out = runner(mock_client, *args)
    parsed = json.loads(out)
    assert "error" in parsed
    assert method in parsed["error"]
    # WHY: don't leak internals/stack traces to the model.
    assert "Traceback" not in out


def test_build_client_constructs_wigolo_client(monkeypatch):
    captured = {}

    class FakeClient:
        def __init__(self, **kw):
            captured.update(kw)

    monkeypatch.setattr(_core, "Client", FakeClient)
    _core.build_client(base_url="http://127.0.0.1:9999", token="t", local=False)
    assert captured == {
        "base_url": "http://127.0.0.1:9999",
        "token": "t",
        "local": False,
    }
