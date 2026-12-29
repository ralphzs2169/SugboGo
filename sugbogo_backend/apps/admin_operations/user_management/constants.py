from django.db import models


class AdminRemovalReason(models.TextChoices):
    """Lists why an Admin's access can be removed."""

    RESIGNED = "resigned", "Resigned"
    CONTRACT_ENDED = "contract_ended", "Contract ended"
    TERMINATED = "terminated", "Terminated"
    OTHER = "other", "Other"
