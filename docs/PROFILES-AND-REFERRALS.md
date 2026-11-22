# Detailed profiles and invitation credits

## Personal profiles

Profiles include name, introduction and 47 detailed fields grouped into home/identity, relationships/values, education/career, personality/everyday life, pets/food/wellbeing, and sport/lifestyle.

Every detail field starts private. The member explicitly chooses which individual details appear in verified-member discovery. The server filters responses; privacy does not rely on hiding fields in the browser. Name and introduction appear in verified-member discovery. Race, ethnicity, faith, allergies, accessibility, family plans and body type are optional and do not affect completion or credits. These are self-described statements, not verified attributes, medical advice or matchmaking scores. The application does not infer them from photographs.

The canonical field definitions live in `shared/profile-fields.json`, shared by the backend and web editor. Unknown fields are ignored; values must be text up to 500 characters with valid choices for enumerated fields. Request bodies are bounded to 64 KiB. Profile saves replace the submitted details and sharing list; omitted details in a legacy update preserve previous values. Clearing a field uses an empty string, and an empty sharing list makes all details private.

## The 80% rule

The version-one score gives one point to each of these 20 fields:

1. First name
2. Introduction (at least 20 characters)
3. City
4. Country
5. Languages
6. Relationship intention
7. Communication style
8. Highest education level
9. Field of study or learning
10. Occupation or current focus
11. Industry or field
12. Work/daily routine
13. Interests and hobbies
14. Likes
15. Dislikes
16. Weekend style
17. Pet preferences
18. Food preferences
19. Activity level
20. Sports played, watched or enjoyed

At least 16 completed fields qualify: 16 / 20 = 80%. Except for the introduction, each response must contain at least two non-whitespace characters. No-pet, no-sport, nontraditional education, caregiving and career-break answers are valid. Completeness measures whether fields contain an answer, not its truthfulness, identity, attractiveness or relationship suitability. Private core answers still count. The server computes the score and ignores client-supplied percentages.

## Attribution and credits

- Each account gets a personal invite code and shareable URL.
- The invited account supplies that code at registration. Authentication validates the code through a private service call and records it in its own database. Existing accounts cannot attach or change referral attribution through the public API.
- Signed authentication claims carry the registered code. Rewards use those claims, never a caller-supplied inviter or claimed completion value.
- The reward service attributes the invited account to the code owner, checks the canonical profile score through a service-authorized internal endpoint, and issues **100 Solace credits** at 80% or more.
- A unique ledger constraint on the invited account prevents duplicate awards, including repeated saves, concurrent syncs, relogin, service restarts or completing the profile again later.
- Rewards are cumulative: two qualifying accounts earn 200 credits, three earn 300. The invitee receives no inviter reward for their own signup. Direct self-referral is rejected by attribution rules and database constraints.
- Earned credits stay in the ledger if the profile later becomes less complete. An authorized fraud reversal adds a separate debit against the original award. The balance is the sum of awards and reversals.
- Referral history shows a private reward reference, completion and reward status. The reference can be shared with support. The invited person's email, private answers and staff decisions stay out of member history.

## Fraud review and credit reversals

In **Staff workspace → Referral rewards**, Admin, Global Admin and Security can review invitations by reward reference, view prior decisions and hold or release rewards. The recent activity view shows referrals from inviters with five or more joins in the last 24 hours. That signal only helps staff decide which referrals to inspect. A reviewer cannot act on their own referral.

A hold blocks a pending award. Releasing it checks the current profile and both accounts again. A hold on an awarded reward leaves the credits in the ledger until a reversal is approved. Admin and Global Admin can reverse a held award with their current password and a fresh authenticator code. Review changes use a version check, and a database transaction records the reversal and its audit entry together. A unique link to the original award prevents repeated debits. A reversed referral cannot earn the same award again.

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/referrals/staff/rewards?view=held` | Up to 20 items, optional `before` cursor. Views are `held`, `activity`, `all` and `reversed`. |
| GET | `/api/referrals/staff/rewards/:reference` | Reward details and up to 20 audit decisions. |
| POST | `/api/referrals/staff/rewards/:reference/hold` | Current version and a structured review reason. |
| POST | `/api/referrals/staff/rewards/:reference/release` | Current version and reason `cleared`. |
| POST | `/api/referrals/staff/rewards/:reference/reverse` | Current version, reason, password and fresh authenticator code. |

The private review trail stores role, reason, action and date. Account erasure removes review records involving the account and anonymizes its staff actions on other referrals. If an invited account is erased, the inviter keeps the original award and any related debit under an anonymized reference.

## Reliability

The referral service has an independent database on port 4104. Auth stores the immutable signup code and keeps its delivery pending until the referral service acknowledges attribution. Every 15 seconds the service can ingest a batch of up to 12 signups and revisit up to 12 pending completions. An inviter dashboard refresh also pulls pending signups for that invite code and checks up to eight pending completions. An invitee need not return after signup to be counted. Profile saves do not wait on reward sync. Account eligibility is checked before an award, and neither a restricted account nor an account pending deletion earns a new award while that restriction applies. Signup without a code does not depend on the referral service. Signup with a code fails clearly if the code is invalid or cannot be validated.

The local launcher and Docker pilot both include the service. SQLite columns are added compatibly for existing local databases. Private completion/validation endpoints require service claims and are blocked by the public gateway.

## Pilot boundaries

Credits have no cash value, cannot be spent yet and do not trigger payment providers. Completion is not proof of a unique human. Real identity verification, resistance to duplicate identities, an approved fraud policy and verified redemption controls are required before offering economically valuable rewards. Unique email/account constraints do not prevent the same person creating multiple accounts.

Local invite links use the current origin, including localhost during development. Hosting is required before links work for friends on other devices. In-memory sessions expire after one hour; referral attribution and credits persist in service databases.

Tests cover the 75%/80% threshold, optional sensitive fields, server-side field privacy, invalid codes, registration attribution, replay protection, multiple qualifying invitees, concurrent synchronization, login persistence, declining completeness after qualification, reward-service outages, migration from award-only records, staff authorization, holds, concurrent reversal attempts, activity filtering and erasure. Browser QA at a 390 px viewport confirmed a fictional hold and authenticator-confirmed reversal.
