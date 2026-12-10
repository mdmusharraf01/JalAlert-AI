"""Logging setup for the JalAlert AI backend (standard library only)."""

import logging

_HANDLER_NAME = "jalalert_console"
_LOG_FORMAT = "%(asctime)s | %(levelname)-8s | %(name)s | %(message)s"
_DATE_FORMAT = "%Y-%m-%d %H:%M:%S"


def setup_logging(debug: bool = False) -> None:
    """Configure console logging on the root logger.

    Sets the root level to DEBUG when ``debug`` is True, otherwise INFO.
    The function is safe to call repeatedly: it keeps a single console
    handler of its own (identified by name), updates that handler's level
    and formatter on later calls, and never removes or replaces handlers
    added by other code or libraries.

    Args:
        debug: Enable verbose DEBUG-level logging.
    """
    level = logging.DEBUG if debug else logging.INFO
    root = logging.getLogger()
    root.setLevel(level)

    handler = next((h for h in root.handlers if h.get_name() == _HANDLER_NAME), None)
    if handler is None:
        handler = logging.StreamHandler()
        handler.set_name(_HANDLER_NAME)
        root.addHandler(handler)

    handler.setLevel(level)
    handler.setFormatter(logging.Formatter(_LOG_FORMAT, datefmt=_DATE_FORMAT))