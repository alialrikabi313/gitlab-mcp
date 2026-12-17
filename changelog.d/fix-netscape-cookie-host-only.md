### Fixed

- `GITLAB_AUTH_COOKIE_PATH` now reads the include-subdomains column of the
  Netscape cookie file (#1206). An entry with `FALSE` and no leading `.` loads as a
  host-only cookie, so cookies for a GitLab reached by an IP address or a
  single-label host such as `gitlab` work, and no longer stop the whole file from
  loading. A host-only cookie for a hostname is no longer sent to its subdomains.
  The IP address warning is now logged only for entries that still cannot be used
  (an IP domain with `TRUE` or a leading `.`).
