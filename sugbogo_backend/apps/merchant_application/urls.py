from django.urls import path
from apps.business.views.business_email_views import (
    ApplicationEmailConfirmView,
    ApplicationEmailSendCodeView,
)

from .views.duplicate_views import MerchantDuplicateWarningView

from .views.application_location_views import (
    location_save_view,
)
from .views.application_views import (
    MerchantApplicationStatusView,
    MerchantApplicationView,
    MerchantModeAcknowledgeView,
)
from .views.category_options_views import CategoryOptionsView
from .views.cluster_options_views import ClusterOptionsView
from .views.document_views import (
    ApplicationDocumentAccessView,
    ApplicationDocumentPreviewView,
    document_save_view,
)
from .views.identity_views import identity_save_view
from .views.location_views import (
    nearby_landmarks_view,
    place_details_view,
    place_search_view,
    reverse_geocode_view,
)
from .views.operating_hours_views import operating_hours_save_view
from .views.photo_views import photo_save_view
from .views.review_views import application_review_view
from .views.tag_options_views import SpecialtyTagOptionsView

urlpatterns = [
    path(
        "duplicate-warning/",
        MerchantDuplicateWarningView.as_view(),
        name="merchant-duplicate-warning",
    ),
    # Merchant Application Options endpoints
    path("clusters/", ClusterOptionsView.as_view(), name="cluster-options"),
    path("categories/", CategoryOptionsView.as_view(), name="category-options"),
    path("specialty-tags/", SpecialtyTagOptionsView.as_view(), name="specialty-tag-options"),
    
    # Google Places API endpoints
    path("places/search/", place_search_view, name="place-search"),
    path("places/details/", place_details_view, name="place-details"),
    path("reverse-geocode/", reverse_geocode_view, name="reverse-geocode"),
    path("nearby-landmarks/", nearby_landmarks_view, name="nearby-landmarks"),

    # Merchant Application
    path("", MerchantApplicationView.as_view(), name="application-detail"),
    path("submit/", MerchantApplicationView.as_view(), name="application-submit"),

    # Merchant Application Sections
    path("identity/", identity_save_view, name="application-identity"),
    path(
        "business-email/send-code/",
        ApplicationEmailSendCodeView.as_view(),
        name="application-business-email-send-code",
    ),
    path(
        "business-email/verify/",
        ApplicationEmailConfirmView.as_view(),
        name="application-business-email-verify",
    ),
    path("location/", location_save_view, name="application-location"),
    path("operating-hours/", operating_hours_save_view,name="application-operating-hours",),
    path("photos/",name="application-photos",view=photo_save_view,),
    path("documents/",document_save_view,name="application-document-upload",),
    path(
        "documents/<int:document_id>/access/",
        ApplicationDocumentAccessView.as_view(),
        name="application-document-access",
    ),
    path(
        "documents/preview/<str:token>/",
        ApplicationDocumentPreviewView.as_view(),
        name="application-document-preview",
    ),
    path("<int:application_id>/review/", application_review_view, name="application-review"),

    path("status/", MerchantApplicationStatusView.as_view(), name="application-status"),
    path("acknowledge-merchant-mode/", MerchantModeAcknowledgeView.as_view(), name="acknowledge-merchant-mode"),
]
