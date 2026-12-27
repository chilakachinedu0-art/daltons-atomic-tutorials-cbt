# DALTON'S ATOMIC TUTORIALS CBT APP

A working starter project for a browser-based CBT system. It includes:
- Admin login and student self-registration
- Teacher exam creation, question entry and publishing controls
- Open exams and restricted exams (generated access code + teacher-set password)
- Student exam-taking screen, countdown timer, question navigation and auto-marking
- Immediate score display when enabled
- Admin results dashboard
- Live classroom chat using Socket.IO
- Light/dark theme toggle

## Requirements
- Node.js 20 or newer
- npm

## Run locally
1. Extract the ZIP.
2. Open a terminal in this project folder.
3. Install dependencies:
   ```bash
   npm install
   ```
4. Copy `.env.example` to `.env`.
5. In `.env`, set a long random `JWT_SECRET` (at least 32 characters), and change `ADMIN_PASSWORD`.
6. Start the app:
   ```bash
   npm start
   ```
7. Open http://localhost:3000

The initial administrator username/password are the values in `.env` (`admin` and the configured `ADMIN_PASSWORD` by default). Keep the password private and change it before using the app with students.

## Suggested first test
1. Log in using the administrator account.
2. Create an exam in Open mode.
3. Add questions using the question form.
4. Open another browser/private window and register a student account.
5. Start the exam, answer and submit.
6. Return to the administrator account and refresh the results section.

## Important starter-project limitations
This is a foundation, not a production-hardened examination service:
- The browser timer is a convenience; server-side exam start/deadline enforcement is not yet implemented. A production version must store attempt start times and enforce deadlines on the server.
- One attempt per student per exam is enforced, but there is no teacher reset/reopen workflow yet.
- Questions are objective multiple-choice only (four options in this starter).
- Chat is a shared classroom room; moderation, reporting, blocking and teacher-only announcements should be added before a large deployment.
- No email/phone verification, password reset, audit log, rate limiting, backup automation or deployment configuration is included.
- For production, use HTTPS, strong unique secrets, database backups, rate limiting, access controls and tested server-side exam timing. Do not publish `.env`.

## Important security notes
Correct answers are stored on the server and are not sent to students when the exam begins. Student submissions are marked on the server. Never put admin credentials, JWT secrets or answer keys in frontend code.
