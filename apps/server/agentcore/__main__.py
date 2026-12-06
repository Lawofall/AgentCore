"""Console entry point for running the AgentCore API server.

Usage:
    uv run agentcore           # via the project script
    uv run python -m agentcore

Host / port / reload are read from Settings (.env) so that manual runs match the
VS Code auto-start task instead of hardcoding the same flags in two places.

Build provenance (GIT_SHA / BUILT_AT) is resolved here — before Settings is
imported — so a manual run and the systemd ExecStart share one stamping seam and
every uvicorn reload worker inherits the values (children inherit the parent
environment). The release pipeline may inject them via the environment, which
always takes precedence.
"""

from agentcore.buildinfo import resolve_build_provenance


def main() -> None:
    # Must precede the Settings import so the stamped values reach config and,
    # in reload mode, every worker process that re-reads the environment.
    resolve_build_provenance()

    import multiprocessing

    import uvicorn

    from agentcore.config import settings
    from agentcore.main import _validate_single_process_assumptions
    from agentcore.startup_port import ensure_port_available

    # AGENTCORE_RELOAD=false: keep DEBUG=true (console logs / auto-migrate) but
    # disable WatchFiles so long live runs survive agentcore/ saves. None = legacy
    # (reload follows debug).
    if settings.agentcore_reload is None:
        reload = settings.debug
    else:
        reload = bool(settings.agentcore_reload)
    if not reload and settings.agentcore_reload is False:
        print(
            "WatchFiles reload disabled (AGENTCORE_RELOAD=false): long SSE would be "
            "killed by timeout_graceful_shutdown=2. Restart the backend after code changes.",
            flush=True,
        )

    # Only the true launcher process probes. Uvicorn reload workers are spawn
    # children that must not fail-fast against the socket the reloader already
    # bound (and must not print a false "another instance" error).
    if multiprocessing.current_process().name == "MainProcess":
        ensure_port_available(settings.host, settings.port)
        # Refuse multi-worker before uvicorn binds (same check runs again in
        # lifespan): fulfill hub + conversation event stream are process-local.
        _validate_single_process_assumptions()

    uvicorn.run(
        "agentcore.main:app",
        host=settings.host,
        port=settings.port,
        # Hot-reload: DEBUG + AGENTCORE_RELOAD.
        reload=reload,
        # Pin single worker when not reloading (reload mode is already one child).
        # Operators wrapping the image may still set WEB_CONCURRENCY etc.; startup
        # refuses those outright until cross-process fan-out lands.
        workers=1 if not reload else None,
        # Watch only the app package, not the whole cwd: apps/server also holds
        # test artifacts (.pytmp/.pytest_*) full of .py fixtures whose churn would
        # otherwise trigger endless reloads. (Ignored when reload is off.)
        reload_dirs=["agentcore"],
        # Batch rapid saves (parallel agents touching agentcore/) into one reload so
        # the reloader doesn't churn through shutdown/start cycles that can leave
        # port 8000 empty while the terminal still looks "running".
        reload_delay=0.5 if reload else None,
        # Reload: a save must not block forever draining the long-lived SSE stream
        # ("Waiting for connections to close" → no new worker → API dead). Cap at
        # 2s so WatchFiles force-closes lingering streams and the worker restarts.
        # Prod (reload off): a finite drain so SIGTERM reaches FastAPI
        # lifespan before Docker's 40s grace; None waits forever on SSE keep-alives.
        timeout_graceful_shutdown=(
            2 if reload else settings.uvicorn_graceful_shutdown_seconds
        ),
    )


if __name__ == "__main__":
    main()
