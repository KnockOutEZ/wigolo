"""Unit tests for WigoloSearchTool and WigoloFetchTool."""

from __future__ import annotations

import asyncio
import json
from unittest.mock import AsyncMock, MagicMock

import pytest

from wigolo_langchain.tools import WigoloSearchTool, WigoloFetchTool
from wigolo_langchain.types import SearchInput, FetchInput
from wigolo_langchain.client import WigoloMcpClient


def _make_search_output(query: str = "test", n_results: int = 1) -> dict:
    return {
        "results": [
            {
                "title": f"Result {i}",
                "url": f"https://example.com/{i}",
                "snippet": f"Snippet {i}",
                "markdown_content": f"# Result {i}\nContent.",
                "relevance_score": 0.9 - i * 0.1,
            }
            for i in range(n_results)
        ],
        "query": query,
        "engines_used": ["duckduckgo"],
        "total_time_ms": 500,
    }


def _make_fetch_output(url: str = "https://example.com") -> dict:
    return {
        "url": url,
        "title": "Example Page",
        "markdown": "# Example\nFull page content.",
        "metadata": {"description": "An example"},
        "links": ["https://example.com/other"],
        "images": [],
        "cached": False,
    }


class TestWigoloSearchToolConfig:
    """Test search tool configuration."""

    def test_name_is_wigolo_search(self):
        tool = WigoloSearchTool(client=MagicMock())
        assert tool.name == "wigolo_search"

    def test_description_is_nonempty(self):
        tool = WigoloSearchTool(client=MagicMock())
        assert len(tool.description) > 20

    def test_args_schema_is_search_input(self):
        tool = WigoloSearchTool(client=MagicMock())
        assert tool.args_schema == SearchInput


class TestWigoloSearchToolRun:
    """Test search tool execution."""

    @pytest.mark.asyncio
    async def test_arun_returns_json_string(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output())

        tool = WigoloSearchTool(client=mock_client)
        result = await tool.ainvoke({"query": "test"})

        parsed = json.loads(result)
        assert "results" in parsed
        assert len(parsed["results"]) == 1

    @pytest.mark.asyncio
    async def test_arun_passes_all_parameters(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output())

        tool = WigoloSearchTool(client=mock_client)
        await tool.ainvoke({
            "query": "react hooks",
            "max_results": 3,
            "include_domains": ["react.dev"],
            "category": "docs",
        })

        call_args = mock_client.call_tool.call_args[0]
        assert call_args[0] == "search"
        params = call_args[1]
        assert params["query"] == "react hooks"
        assert params["max_results"] == 3
        assert params["include_domains"] == ["react.dev"]
        assert params["category"] == "docs"

    @pytest.mark.asyncio
    async def test_arun_sends_read_three_by_default_and_never_include_content(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output())

        await WigoloSearchTool(client=mock_client).ainvoke({"query": "q"})

        params = mock_client.call_tool.call_args[0][1]
        # WHY: the tool returns page evidence, and wigolo search reads no
        # pages unless asked. include_content is deprecated and goes away.
        assert params["read"] == 3
        assert "include_content" not in params

    @pytest.mark.asyncio
    async def test_direct_run_and_arun_calls_also_default_to_read_three(self):
        # WHY: invoke fills the schema default, but _run/_arun called directly
        # use their own signature defaults; both must ask for the pages.
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output())
        tool = WigoloSearchTool(client=mock_client)

        await tool._arun(query="q")
        assert mock_client.call_tool.call_args[0][1]["read"] == 3
        await asyncio.to_thread(tool._run, query="q")
        assert mock_client.call_tool.call_args[0][1]["read"] == 3

    @pytest.mark.parametrize("read", [0, 1, 2, 3])
    def test_run_sends_the_read_value_it_is_given(self, read):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output())

        WigoloSearchTool(client=mock_client).invoke({"query": "q", "read": read})

        params = mock_client.call_tool.call_args[0][1]
        # WHY: the sync path builds its own params; read: 0 must reach wigolo as 0.
        assert params["read"] == read

    @pytest.mark.asyncio
    async def test_arun_sends_the_read_value_it_is_given(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output())

        await WigoloSearchTool(client=mock_client).ainvoke({"query": "q", "read": 0})

        params = mock_client.call_tool.call_args[0][1]
        assert params["read"] == 0

    @pytest.mark.parametrize("value", [False, True])
    def test_invoke_refuses_include_content_with_an_error_that_names_read(self, value):
        from pydantic import ValidationError

        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output())

        # WHY: the schema used to drop the unknown key, so include_content=False
        # (asking for snippets) read three pages. The caller must hear the rename.
        with pytest.raises(ValidationError, match="use read"):
            WigoloSearchTool(client=mock_client).invoke({"query": "q", "include_content": value})
        mock_client.call_tool.assert_not_called()

    @pytest.mark.asyncio
    async def test_ainvoke_refuses_include_content_with_an_error_that_names_read(self):
        from pydantic import ValidationError

        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output())

        with pytest.raises(ValidationError, match="use read"):
            await WigoloSearchTool(client=mock_client).ainvoke({"query": "q", "include_content": False})
        mock_client.call_tool.assert_not_called()

    @pytest.mark.asyncio
    async def test_direct_run_and_arun_refuse_include_content_instead_of_dropping_it(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output())
        tool = WigoloSearchTool(client=mock_client)

        # WHY: _run/_arun take **kwargs, which swallowed include_content silently.
        with pytest.raises(TypeError, match="use read"):
            await tool._arun(query="q", include_content=False)
        with pytest.raises(TypeError, match="use read"):
            tool._run(query="q", include_content=False)
        mock_client.call_tool.assert_not_called()

    def test_include_content_refusal_points_at_the_field_so_agent_runtimes_relay_it(self):
        from pydantic import ValidationError

        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output())

        # WHY: LangGraph's ToolNode keeps only validation errors that carry a
        # location. A model-level error has loc=(), so the model saw an empty
        # error and never learned to use read.
        tool = WigoloSearchTool(client=mock_client)
        with pytest.raises(ValidationError) as exc:
            tool.invoke({"query": "q", "include_content": False})
        errors = exc.value.errors()
        assert len(errors) == 1
        assert errors[0]["loc"] == ("include_content",)
        assert "use read" in errors[0]["msg"]
        mock_client.call_tool.assert_not_called()
        # The model is never offered the removed key.
        assert "include_content" not in tool.tool_call_schema.model_json_schema()["properties"]

    def test_search_input_read_defaults_to_three_and_rejects_out_of_range(self):
        from pydantic import ValidationError

        assert SearchInput(query="q").read == 3
        assert "include_content" not in SearchInput.model_json_schema()["properties"]
        assert "include_content" not in SearchInput(query="q").model_dump()
        # WHY: wigolo refuses read outside 0..3; the model should hear it at the
        # schema, before a call is made.
        for bad in (-1, 4, True):
            with pytest.raises(ValidationError):
                SearchInput(query="q", read=bad)

    @pytest.mark.asyncio
    async def test_arun_with_error_returns_error_json(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(
            return_value={"error": "Search failed", "results": [], "query": "test", "engines_used": [], "total_time_ms": 0}
        )

        tool = WigoloSearchTool(client=mock_client)
        result = await tool.ainvoke({"query": "test"})

        parsed = json.loads(result)
        assert "error" in parsed

    @pytest.mark.asyncio
    async def test_arun_with_client_exception_returns_error(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(side_effect=Exception("Connection lost"))

        tool = WigoloSearchTool(client=mock_client)
        result = await tool.ainvoke({"query": "test"})

        parsed = json.loads(result)
        assert "error" in parsed
        assert "Connection lost" in parsed["error"]

    @pytest.mark.asyncio
    async def test_arun_with_empty_query(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_search_output("", 0))

        tool = WigoloSearchTool(client=mock_client)
        result = await tool.ainvoke({"query": ""})

        parsed = json.loads(result)
        assert parsed["results"] == []


class TestWigoloFetchToolConfig:
    """Test fetch tool configuration."""

    def test_name_is_wigolo_fetch(self):
        tool = WigoloFetchTool(client=MagicMock())
        assert tool.name == "wigolo_fetch"

    def test_description_is_nonempty(self):
        tool = WigoloFetchTool(client=MagicMock())
        assert len(tool.description) > 20

    def test_args_schema_is_fetch_input(self):
        tool = WigoloFetchTool(client=MagicMock())
        assert tool.args_schema == FetchInput


class TestWigoloFetchToolRun:
    """Test fetch tool execution."""

    @pytest.mark.asyncio
    async def test_arun_returns_json_string(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_fetch_output())

        tool = WigoloFetchTool(client=mock_client)
        result = await tool.ainvoke({"url": "https://example.com"})

        parsed = json.loads(result)
        assert parsed["title"] == "Example Page"
        assert "# Example" in parsed["markdown"]

    @pytest.mark.asyncio
    async def test_arun_passes_section_parameter(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_fetch_output())

        tool = WigoloFetchTool(client=mock_client)
        await tool.ainvoke({"url": "https://example.com", "section": "API"})

        call_args = mock_client.call_tool.call_args[0]
        assert call_args[0] == "fetch"
        assert call_args[1]["section"] == "API"

    @pytest.mark.asyncio
    async def test_arun_passes_render_js_parameter(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_fetch_output())

        tool = WigoloFetchTool(client=mock_client)
        await tool.ainvoke({"url": "https://example.com", "render_js": "always"})

        call_args = mock_client.call_tool.call_args[0]
        assert call_args[1]["render_js"] == "always"

    @pytest.mark.asyncio
    async def test_arun_with_client_exception_returns_error(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(side_effect=Exception("Timeout"))

        tool = WigoloFetchTool(client=mock_client)
        result = await tool.ainvoke({"url": "https://example.com"})

        parsed = json.loads(result)
        assert "error" in parsed
        assert "Timeout" in parsed["error"]

    @pytest.mark.asyncio
    async def test_arun_with_error_response(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(
            return_value={"error": "404 Not Found", "url": "https://example.com", "title": "", "markdown": "", "metadata": {}, "links": [], "images": [], "cached": False}
        )

        tool = WigoloFetchTool(client=mock_client)
        result = await tool.ainvoke({"url": "https://example.com"})

        parsed = json.loads(result)
        assert "error" in parsed

    @pytest.mark.asyncio
    async def test_arun_with_auth_parameter(self):
        mock_client = AsyncMock(spec=WigoloMcpClient)
        mock_client.call_tool = AsyncMock(return_value=_make_fetch_output())

        tool = WigoloFetchTool(client=mock_client)
        await tool.ainvoke({"url": "https://internal.com", "use_auth": True})

        call_args = mock_client.call_tool.call_args[0]
        assert call_args[1]["use_auth"] is True
