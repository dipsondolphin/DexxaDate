# Conversation organization

In **Messages**, choose **Inbox**, **Unread**, **Favorites**, or **Archived**. Open a conversation to add or remove its favorite, archive it, or move it back to the inbox. These choices belong to your account and sync across its open inboxes.

Archiving preserves message history and unread counts. **Unread** includes archived conversations with unread messages, and **Favorites** includes archived conversations you starred. A newly received message, photo or voice note moves the recipient’s archived conversation back to the inbox. The conversation keeps its favorite and the unread count continues to reflect which messages you have viewed. Sending a reply from your own archive leaves it there. A retry of an already published message leaves archive state unchanged.

The inbox opens with the most recently active conversations. Use **Older** and **Newer** to browse the selected filter. A new reply puts that conversation on the first inbox page. Connections and incoming notifications can still open the conversation directly. Blocking and ending a connection continue to restrict history, sending and read acknowledgments.

## API

| Request | Behavior |
| --- | --- |
| `GET /api/relationships/conversations?order=activity&filter=inbox` | Lists up to 100 member-owned conversations in descending activity order |
| `GET /api/relationships/conversations?order=activity&filter=archived&before=CURSOR` | Opens the next page for that filter using the returned `nextCursor` |
| `PUT /api/relationships/connections/:id/organization` | Saves both boolean flags using the caller’s current `version` |

Filters are `inbox`, `unread`, `favorites`, `archived`, and `all`. Both conversation lists and history return the caller’s `organization` flags and version. An unchanged preference save leaves the version alone. A stale update returns HTTP 409. The existing list without `order=activity` keeps its original limit and ordering. The organization route requires an account session and an accepted, open connection. Other members receive only their own preferences.

Conversation organization is stored with the relationships service. Inserting a published message clears the recipient’s archive flag atomically, including photos and voice notes. Preference changes send a private sync hint to the caller’s other inboxes. Message activity and badges retain their existing delivery paths.

## Verification

The production build and the conversation organization, messaging, and network review integrations passed. The new integration covers private flags, concurrent edits, reload after a service restart, unread archives, published-message restoration, retry behavior, blocking, and activity pagination beyond 100 threads.
