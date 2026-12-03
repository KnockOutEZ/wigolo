"""WigoloSearchRetriever — LangChain BaseRetriever backed by wigolo search."""

from __future__ import annotations

import asyncio
import logging
from typing import Any, Optional

from langchain_core.callbacks import CallbackManagerForRetrieverRun
from langchain_core.documents import Document
from langchain_core.retrievers import BaseRetriever
from pydantic import ConfigDict, Field, model_validator

from wigolo_langchain.client import WigoloMcpClient
from wigolo_langchain.types import INCLUDE_CONTENT_REMOVED

logger = logging.getLogger(__name__)

# wigolo cuts each read page to 30,000 characters and shares 50,000 characters
# of page text across the pages it reads. The cap leaves room for the
# 25-character marker a cut page ends with, so every read page fits the budget
# and a long first page cannot starve the others.
_SERVER_PAGE_MAX_CHARS = 30_000
_SERVER_TOTAL_MAX_CHARS = 50_000
_TRUNC_MARKER_CHARS = 25


def page_text_max_chars(read: int) -> int:
    """Per-page cap on page text for a search that reads `read` pages."""
    return min(_SERVER_PAGE_MAX_CHARS, _SERVER_TOTAL_MAX_CHARS // read - _TRUNC_MARKER_CHARS)


# Flags wigolo sets on a result whose page text was cut, not read, or
# replaced by the snippet.
_PAGE_FLAGS = ("content_truncated", "fetch_failed", "content_from_snippet")


class WigoloSearchRetriever(BaseRetriever):
    """Retriever that uses wigolo's search tool to find relevant documents.

    Each search result is converted to a LangChain Document with the page's
    markdown content as page_content and url/title/score as metadata.
    """

    client: Any = Field(description="WigoloMcpClient instance")
    max_results: int = Field(default=5, description="Maximum search results")
    read: int = Field(
        default=3, ge=0, le=3, strict=True,
        description="How many top result pages wigolo reads, 0-3; their Documents hold page text, the rest snippets (0 reads none)",
    )
    include_domains: Optional[list[str]] = Field(default=None, description="Domain whitelist")
    exclude_domains: Optional[list[str]] = Field(default=None, description="Domain blacklist")
    category: Optional[str] = Field(default=None, description="Search category")
    time_range: Optional[str] = Field(default=None, description="Time range filter")
    from_date: Optional[str] = Field(default=None, description="Results after this ISO date")
    to_date: Optional[str] = Field(default=None, description="Results before this ISO date")

    model_config = ConfigDict(arbitrary_types_allowed=True)

    @model_validator(mode="before")
    @classmethod
    def _refuse_include_content(cls, data: Any) -> Any:
        # Unknown fields are ignored, so include_content=False would read three pages.
        if isinstance(data, dict) and "include_content" in data:
            raise ValueError(INCLUDE_CONTENT_REMOVED)
        return data

    def _get_relevant_documents(
        self,
        query: str,
        *,
        run_manager: Optional[CallbackManagerForRetrieverRun] = None,
    ) -> list[Document]:
        """Synchronous retrieval — runs the async method in an event loop."""
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            loop = None

        if loop and loop.is_running():
            import concurrent.futures
            with concurrent.futures.ThreadPoolExecutor() as pool:
                future = pool.submit(asyncio.run, self._aget_relevant_documents(query))
                return future.result()
        else:
            return asyncio.run(self._aget_relevant_documents(query))

    async def _aget_relevant_documents(
        self,
        query: str,
        *,
        run_manager: Optional[CallbackManagerForRetrieverRun] = None,
    ) -> list[Document]:
        """Search wigolo and convert results to LangChain Documents."""
        search_params: dict[str, Any] = {
            "query": query,
            "max_results": self.max_results,
            "read": self.read,
        }
        # wigolo returns the text of the pages it read only when asked for it.
        if self.read > 0:
            search_params["include_full_markdown"] = True
            search_params["max_content_chars"] = page_text_max_chars(self.read)

        if self.include_domains:
            search_params["include_domains"] = self.include_domains
        if self.exclude_domains:
            search_params["exclude_domains"] = self.exclude_domains
        if self.category:
            search_params["category"] = self.category
        if self.time_range:
            search_params["time_range"] = self.time_range
        if self.from_date:
            search_params["from_date"] = self.from_date
        if self.to_date:
            search_params["to_date"] = self.to_date

        try:
            output = await self.client.call_tool("search", search_params)
        except Exception as exc:
            logger.error("wigolo search failed: %s", exc)
            return []

        results = output.get("results", [])
        if not results:
            return []

        documents: list[Document] = []
        for result in results:
            page_text = result.get("markdown_content")
            page_content = page_text or result.get("snippet", "")
            metadata = {
                "title": result.get("title", ""),
                "url": result.get("url", ""),
                "relevance_score": result.get("relevance_score", 0.0),
                "source": "wigolo",
                "content": "page" if page_text and not result.get("content_from_snippet") else "snippet",
            }
            if result.get("snippet"):
                metadata["snippet"] = result["snippet"]
            for flag in _PAGE_FLAGS:
                if result.get(flag):
                    metadata[flag] = result[flag]

            documents.append(Document(page_content=page_content, metadata=metadata))

        return documents
