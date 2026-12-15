"""工具展示载荷（display）在引擎侧的出入口。

`handler` 可以只回文本，也可以回 `(text, display)`；引擎把 display 原样带进
`tool_end` 与落库的 step 记录，前端据此富渲染，不再解析 result 文本。
"""

import asyncio
from typing import Any

from agentcore.agents.engine import FunctionAgentTool


def _tool(handler: Any) -> FunctionAgentTool:
    return FunctionAgentTool(
        name="demo",
        description="demo tool",
        parameters={"type": "object", "properties": {}},
        handler=handler,
    )


def test_text_only_handler_has_no_display() -> None:
    async def handler(_args: dict[str, Any]) -> str:
        return "done"

    text, display = asyncio.run(_tool(handler).execute_with_display({}))
    assert text == "done"
    assert display is None


def test_tuple_handler_carries_display() -> None:
    payload = {"query": "q", "results": [{"url": "https://example.com"}]}

    async def handler(_args: dict[str, Any]) -> tuple[str, dict[str, Any] | None]:
        return "json text", payload

    text, display = asyncio.run(_tool(handler).execute_with_display({}))
    assert text == "json text"
    assert display == payload


def test_execute_still_returns_plain_text() -> None:
    async def handler(_args: dict[str, Any]) -> tuple[str, dict[str, Any] | None]:
        return "json text", {"any": "payload"}

    assert asyncio.run(_tool(handler).execute({})) == "json text"