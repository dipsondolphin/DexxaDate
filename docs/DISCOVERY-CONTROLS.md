# Discovery limits and saved profiles

The discovery allowance counts a profile once per UTC day. Each allocation uses one server timestamp for membership expiry, the usage date, the record timestamp and the next reset. Filtered pages advance through the candidate stream. If a page contains an unseen profile beyond the allowance, its cursor stops before the first skipped result and the web app displays the reset time. Already-discovered profiles on the same page remain visible.

Select **Save profile** on a discovery card to keep it in **Saved profiles**. A verified member can save up to 40 profiles they have previously discovered. Each read checks live verification, visibility and blocks before returning public fields and approved media references. No member receives a notification when someone saves their profile.

Unavailable saves appear as a count. Members can remove them without exposing the identities behind that count. A saved entry stores only an account reference, profile reference and save date. It is covered by the owner’s export and cleared if either account is erased.

| Route | Behavior |
| --- | --- |
| `GET /api/profiles/me/saved` | Lists currently visible saves and an unavailable count |
| `PUT /api/profiles/me/saved/:subject` | Saves a previously discovered profile after checking current safety and identity |
| `DELETE /api/profiles/me/saved/:subject` | Removes an owned reference |
| `DELETE /api/profiles/me/saved` | Removes unavailable entries after a current safety and visibility check |
