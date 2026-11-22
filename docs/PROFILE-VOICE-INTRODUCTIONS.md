# Private profile voice introductions

In **My account → Your profile**, a member can record with the microphone or choose an existing M4A, WebM, Ogg or WAV clip. The draft plays locally so they can listen or discard it before submitting. The submit action requires agreement to private staff review. Each profile can keep one introduction.

The server accepts up to 2 MiB of input and checks the container, codec, track count and duration. FFmpeg creates mono AAC in an M4A container. FFprobe checks that the result is no longer than 30 seconds and the compressed clip cannot exceed 256 KB. Metadata is removed. A member can safely retry an interrupted upload with the same file and upload ID. Successful submissions are limited to four per account per hour, and each profile-service process handles one voice encode at a time. [FFmpeg documentation](https://ffmpeg.org/ffmpeg.html)

The service uses private temporary codec files and encrypted storage for the approved-format output. It removes the original audio after processing, sweeps interrupted work directories, and removes any account-specific work during erasure. The existing 90-day policy for photo and video originals is separate.

Admin, Global Admin and Security staff with authenticator-confirmed sessions review clips in **Staff workspace → Voice introductions**. They record a decision and a private note. Approval keeps the recording private. A member with verified identity can then share it, make it private or remove it. Rejection or withdrawal makes it private immediately.

Shared clips appear in discovery, saved profiles and connection profiles under the same visibility, block and identity checks used for other profile media. Each playback fetch checks the current session and permissions. Playback starts only by choice, and the browser releases its temporary audio URL when the player closes. Personal exports include the member's compressed clip and review agreement record. Staff notes stay private.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | /api/profiles/me/voice-introduction | Own clip, review status and processing availability |
| POST | /api/profiles/me/voice-introduction | Raw supported audio, X-Upload-Id and X-Voice-Consent |
| POST | /api/profiles/me/media/:id/sharing | Versioned owner sharing choice |
| POST | /api/profiles/me/media/:id/remove | Versioned owner removal |
| GET | /api/profiles/media/:id/content | Private authorized audio |
| GET | /api/profiles/media/review?kind=voice | Staff review queue |

Voice review covers suitability for sharing. Production device QA, speaker authenticity checks, media load testing and staffed review operations remain pending. Local integration tests cover compression and duration, upload replay, private review, sharing, block enforcement, withdrawal and export. At 390 px, the owner preview loaded the three-second fixture without autoplay or horizontal overflow.
