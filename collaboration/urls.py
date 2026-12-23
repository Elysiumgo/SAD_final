from django.urls import path

from .views import api

urlpatterns = [
    path("chat/messages/", api, {"op": "chat"}),
    path("tasks/", api, {"op": "tasks"}),
    path("tasks/<int:tid>/", api, {"op": "task"}),
    path("tasks/<int:tid>/source/", api, {"op": "source"}),
    path("tasks/handoff/", api, {"op": "handoff"}),
    path("overview/", api, {"op": "overview"}),
]
