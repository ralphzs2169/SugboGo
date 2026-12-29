from rest_framework.throttling import UserRateThrottle


class BusinessEmailCodeThrottle(UserRateThrottle):
    """Limit code requests, including failed sends, per account."""

    scope = "business_email_code"


class BusinessEmailConfirmThrottle(UserRateThrottle):
    """Limit code guesses per account on top of the five tries per code."""

    scope = "business_email_confirm"
