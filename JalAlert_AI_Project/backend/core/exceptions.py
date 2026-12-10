"""Domain exceptions for the JalAlert AI backend.

These exceptions are independent of any web framework. Mapping them to HTTP
responses is the responsibility of the API layer.
"""


class JalAlertException(Exception):
    """Base class for all JalAlert AI application errors.

    Attributes:
        message: Human-readable description of the error.
        code: Stable, machine-readable error code.
    """

    default_code: str = "INTERNAL_ERROR"

    def __init__(self, message: str, code: str | None = None) -> None:
        super().__init__(message)
        self.message: str = message
        self.code: str = self.default_code if code is None else code

    def __str__(self) -> str:
        return self.message


class ResourceNotFoundError(JalAlertException):
    """A requested resource (for example a station) does not exist."""

    default_code = "RESOURCE_NOT_FOUND"


class DataValidationError(JalAlertException):
    """Input or source data failed validation."""

    default_code = "DATA_VALIDATION_ERROR"


class DataUnavailableError(JalAlertException):
    """Required data could not be loaded or is currently unavailable."""

    default_code = "DATA_UNAVAILABLE"


class ServiceUnavailableError(JalAlertException):
    """The service or one of its dependencies is temporarily unavailable."""

    default_code = "SERVICE_UNAVAILABLE"