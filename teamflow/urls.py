from django.contrib.auth.views import LoginView, LogoutView
from django.urls import include, path
from docs import views

base = "workspaces/<int:wid>/documents/"
urlpatterns = [
    path("workspaces/<int:wid>/", include("collaboration.urls")),
    path("login/", LoginView.as_view(template_name="login.html", redirect_authenticated_user=True)),
    path("logout/", LogoutView.as_view()),
    path("", views.home),
    path("w/<int:wid>/", views.page),
    path("w/<int:wid>/<int:did>/", views.page),
    path(base, views.api),
    path(base + "preview", views.api, {"op": "preview"}),
    path(base + "<int:did>/", views.api),
    path(base + "<int:did>/receipts/<uuid:rid>", views.api, {"op": "receipt"}),
    path(base + "<int:did>/<str:op>", views.api),
]
