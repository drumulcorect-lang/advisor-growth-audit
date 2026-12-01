# Security Policy

## Reporting a vulnerability

Please do not report exploitable vulnerabilities in a public issue. Contact the repository maintainer privately at **[security contact email]** with a description, reproduction steps, and potential impact. Replace this placeholder with a monitored address before publishing the repository.

## Scope

The application accepts user-supplied public website URLs and fetches them server-side. URL validation, DNS checks, destination restrictions, redirect validation, and response limits are intended to reduce SSRF and resource-exhaustion risks. They do not guarantee that the application is free of vulnerabilities.

Do not submit private client portals, authenticated URLs, confidential documents, or websites you are not authorized to scan.
