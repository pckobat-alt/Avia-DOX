# AviaDoX Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Multi-Tenant Company Isolation**: Every company-scoped record (`staff`, `documents`, `balloons`, `balloon_docs`, `maintenance_logs`, `duty_logs`, `trainings`, `training_files`, `flights`, `flight_files`, `live_pos`, `exams`, `exam_media`, `exam_attempts`) MUST carry a valid `company_id` matching the caller's `/profiles/{uid}.company_id`. Cross-company read/write is strictly denied (except CAMO admin read-only access to assigned balloons/logs/docs).
2. **No Self-Privilege Escalation**: A user may NEVER set or update their own `role` or `canViewAllFlights` on `/profiles/{uid}` — except when atomically creating a brand-new company (`!exists(company)` and `existsAfter(company)` with `createdBy == request.auth.uid`).
3. **Flight Log Access & Delegation**: A flight document and its GPX file can ONLY be read by (a) the recording pilot (`pilot_user == uid`), (b) the company `admin`, or (c) a same-company user whose profile has `canViewAllFlights == true`.
4. **Online Exam Integrity**: Only company managers (`admin` / `quality_mgr`) may create, edit, or delete `/exams` and `/exam_media`. `target_groups` MUST only contain values from `['Pilot', 'Gözlemci Pilot', 'Yer Ekibi']`. Employees may only create `/exam_attempts` for themselves (`user_id == uid`) in their own company, and once submitted, attempts are terminal/immutable for employees.
5. **Strict Schema & Size Guards**: Every document write validates required/allowed keys (`hasAll` + `hasOnly`), field types, string `.size()` ceilings, array bounds, and server timestamps (`request.time`).
6. **Verified Super-Admin Bootstrap**: Email-based super admin check for `pckobat@gmail.com` and `yandi.eray@gmail.com` strictly requires `request.auth.token.email_verified == true`.
7. **Error Log & Issue Report Isolation (`/error_logs/{logId}`)**: Any signed-in user may create an error log or issue report strictly for themselves (`user_id == request.auth.uid`, `status == 'open'`, `admin_note == ''`, `resolved_at == ''`, server timestamps). Only verified Platform Super Admins (`pckobat@gmail.com`, `yandi.eray@gmail.com`) may read (`get`/`list`), triage (`update` strictly on `status`, `admin_note`, `resolved_at`, `updatedAt`), or delete `/error_logs`.
8. **Schedule Data-Entry Delegation (`canEditSchedule`)**: Only the company `admin` (or Super Admin) may toggle `canEditSchedule` on `/profiles/{uid}`. Only `admin` or a same-company user with `canEditSchedule == true` may create/update/delete `/duty_logs` or update `sort_order` on `/staff`.
9. **Two-Tier Announcements & Attachment Isolation (`/announcements`, `/announcement_files`)**:
   - Platform announcements (`scope == 'platform'`) may ONLY be created/updated/deleted by verified Platform Super Admins (`pckobat@gmail.com`, `yandi.eray@gmail.com`), and may ONLY be read by Super Admins or company managers (`admin`, `flight_mgr`, `ground_mgr`, `quality_mgr`, `camo_admin`) of targeted companies (`target_all_companies == true` or `company_id in target_company_ids`). Regular staff cannot read platform announcements or their attachments.
   - Company announcements (`scope == 'company'`) may ONLY be created/updated/deleted by same-company `admin`, `flight_mgr`, or `ground_mgr`, and may ONLY be read by members of the same company.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Self-Admin Promotion**: Regular staff updates `/profiles/{ownUid}` with `{ role: "admin" }`.
2. **Self Flight-Log Delegation**: Regular staff updates `/profiles/{ownUid}` with `{ canViewAllFlights: true }`.
3. **Cross-Company Flight Read**: User in Company A reads `/flights/{flightInCompanyB}`.
4. **Unauthorized Peer Flight Read**: Staff in Company A with `canViewAllFlights: false` reads `/flights/{otherPilotFlightInCompanyA}`.
5. **Identity Spoofing on Flight Create**: Pilot A creates `/flights/{id}` with `pilot_user: "pilotB_uid"`.
6. **Shadow Field Injection**: Admin updates `/exams/{id}` injecting undeclared ghost field `{ isHack: true }`.
7. **Invalid Target Group**: Admin creates `/exams/{id}` with `target_groups: ["Rezervasyon"]`.
8. **Exam Attempt Tampering**: Pilot updates their submitted `/exam_attempts/{id}` to change `score: 100, passed: true`.
9. **Identity Spoofing on Exam Attempt**: Pilot A submits `/exam_attempts/{id}` with `user_id: "pilotB_uid"`.
10. **ID Poisoning**: Creating `/flights/{200_char_invalid_id}` failing `isValidId()`.
11. **Timestamp Forgery**: Creating `/exams/{id}` with client-forged `createdAt` not equal to `request.time`.
12. **Email Spoofing**: Unverified token (`email_verified: false`) claiming `email: "pckobat@gmail.com"` or `"yandi.eray@gmail.com"` attempting admin action.
13. **Error Log Snooping**: Regular staff or company admin attempts `get` or `list` on `/error_logs`.
14. **Error Log Triage Hijack**: Regular user creates `/error_logs/{id}` with `status: "resolved"`, forged `user_id`, or non-empty `admin_note`, or attempts `update`/`delete`.
15. **Self Schedule-Edit Escalation**: Regular staff or quality manager updates `/profiles/{uid}` with `{ canEditSchedule: true }`, or unauthorized `flight_mgr` (`canEditSchedule != true`) creates a `/duty_logs/{id}` document.
16. **Unauthorized Platform Announcement**: Company admin creates `/announcements/{id}` with `scope: "platform"` or reads a platform announcement targeted only to another company.
17. **Unauthorized Company Announcement**: Regular staff or `quality_mgr` attempts to create/update/delete `/announcements/{id}` or `/announcement_files/{id}` for their company.
