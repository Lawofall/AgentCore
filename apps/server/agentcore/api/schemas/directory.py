"""Account lookup for collaboration-desk invites (找人进协作桌).

Deliberately *not* a directory of relationships: there is no friend graph, no
block list, no who-can-DM privacy, and no "open a chat with this person". The only
consumer is the folder-desk invite combobox — an owner has to be able to name a
teammate by exact username or id, and nothing more. Anything social beyond that
belongs in the chat tool the user already has.
"""

from pydantic import BaseModel, Field


class PersonBrief(BaseModel):
    """Minimal identity for "who is this account" (name + avatar, nothing social)."""

    user_id: str
    username: str
    display_name: str | None = None
    # Relative ``/v1/users/<id>/avatar?v=<hash>``; None = no avatar uploaded.
    avatar_url: str | None = None


class UserSearchResponse(BaseModel):
    data: list[PersonBrief] = Field(default_factory=list)
    total: int = 0
