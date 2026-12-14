# Build status board

Status lives in `status.json`, not in `docs/build-plan.md`.

## Change a status

```sh
pa pull SITE_ID --out ./board --force      # skip if you have docs/build-board
# edit status.json: status, note, pr, updated (and top-level updated)
pa publish ./board --id SITE_ID --json     # same id = new version
```

Repo copy: edit `docs/build-board/status.json`, then `pa publish docs/build-board --id SITE_ID --json`.

`SITE_ID` = `94nh2ohd` (https://artifact.wijma.cloud/page/94nh2ohd).

## Allowed status values

`todo`, `in-progress`, `in-review`, `done`

Dates are `YYYY-MM-DD`. `pr` is a full URL or empty.
