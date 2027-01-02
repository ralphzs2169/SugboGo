# Repeated concerns (Merchant Plus)

Shows problems that several customers mention, with advice written by the team.
It is separate from the free AI review summary and does not change it.

## How it works

1. A timer checks the selected businesses every 5 minutes.
2. If a business has new or edited reviews, Gemini sorts only those reviews into fixed topics.
3. We save review IDs, topic codes, and a text fingerprint. We never save the review text again.
4. Each time the report is opened, the server recounts using the reviews that are eligible at that moment.
   Opening the report never calls Gemini.

| Rule | Value |
|---|---|
| Review age | Last 30 days |
| Reviews needed | 5 eligible reviews |
| Reviews needed per topic | 3 |
| Topics shown | At most 3. Safety is first when it has 3 or more; then highest count; ties use the topic list order |
| Not counted | Unpublished, rejected, pending dispute, device-abuse flag, duplicate content, blank |
| More than 100 reviews | 100 are checked, evenly spread over time |
| Successful updates | 1 per business per Philippine day |
| Tries | At most 3 per day; wait at least 5, then 30 minutes. A setup error stops until the next day |
| Lock | 10 minutes |

Topics and advice have one copy: `apps/merchant_operations/merchant_analytics/repeated_concern_topics.py`.

## Settings

| Name | Default | Meaning |
|---|---|---|
| `REPEATED_CONCERNS_ENABLED` | `False` | Turns on the report and the background updates |
| `REPEATED_CONCERNS_BUSINESS_IDS` | empty | Business IDs separated by commas. Empty means nobody |

It also uses the existing `GEMINI_API_KEY`, `GEMINI_KEYWORD_MODEL`, and `GEMINI_TIMEOUT_SECONDS`.
Changing the model sorts all selected reviews again.
Run the migration first, then restart the API, the Celery worker, and Celery Beat after changing these settings.
Jobs use the default `celery` queue.

## Endpoint

`GET /api/merchant/analytics/premium/repeated-concerns/` takes no options.
It requires login, the merchant role, and Plus. It always uses the signed-in merchant's own business.

| `state` | Meaning |
|---|---|
| `ready` | At least one repeated concern |
| `no_repeated_concern` | Reviews were checked, but no topic has 3 |
| `not_enough_reviews` | Fewer than 5 eligible reviews now |
| `preparing` | No first result yet |
| `outdated` | An older result is available, but some reviews are not checked yet. `concerns` may be empty |
| `failed` | No result yet, and today's tries are used up |
| `feature_off` | Turned off, or this business is not selected. Counts are `null` |

Every state has the same fields: `state`, `period`, `updated_at`, `eligible_review_count`,
`checked_review_count`, `minimum_reviews`, and `concerns`. Each concern has `topic`, `title`, `review_count`,
`advice`, and `supporting_reviews` (`review_id` and `created_at`, newest first).
Without Plus the answer is HTTP 403 with code `PLUS_REQUIRED`.

## Try it locally with a fake Gemini answer

This needs PostgreSQL only: no Redis, worker, or Gemini key. Apply the migration to your local database first.
It saves one row in `BUSINESS_REPEATED_CONCERN`.

Set `REPEATED_CONCERNS_ENABLED=True` and `REPEATED_CONCERNS_BUSINESS_IDS=<your test business ID>` in the terminal,
then run `python manage.py shell` and paste:

```python
import json
from unittest.mock import patch
from django.conf import settings
from apps.merchant_operations.merchant_analytics.services.repeated_concern_report_service import RepeatedConcernReportService
from apps.merchant_operations.merchant_analytics.services.repeated_concern_update_service import RepeatedConcernUpdateService

business_id = min(settings.REPEATED_CONCERNS_BUSINESS_IDS)
fake = lambda *, evidence, **options: (json.dumps({"reviews": [{"n": item["n"], "topics": ["slow_service"]} for item in evidence["reviews"]]}), {})

with patch("apps.shared.services.gemini_structured_service.GeminiStructuredService.generate", side_effect=fake):
    print(RepeatedConcernUpdateService.update(business_id))

print(RepeatedConcernReportService.get_report(business_id))
```

The first line printed should be `updated`. With fewer than 5 eligible reviews it is `not_enough_reviews`.

## Limits to remember

- Names typed inside a review are not removed before sending. Emails and phone numbers are.
- A pending dispute hides its review from this report until the dispute is decided.
- After today's successful update, new reviews wait until the next Philippine day.
- With more than 100 eligible reviews, the sample can also change when old reviews leave the 30-day window.
