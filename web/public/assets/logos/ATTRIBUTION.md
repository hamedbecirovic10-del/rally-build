# App logos

These icons identify services in Rally’s app directory. The marks belong to their respective owners. Their presence does not indicate endorsement.

The [Composio toolkit directory](https://docs.composio.dev/toolkits) supplies each mark at `https://logos.composio.dev/api/{slug}`, where the slug is the PNG filename without its extension. For example, [Gmail](https://logos.composio.dev/api/gmail) is stored as `gmail.png`.

Run `node scripts/logos.mjs` to refresh the full catalog, or add `--missing` to fetch only newly added marks. The offline generator accepts static shapes and bounded embedded pixels. It drops active content, external resources and metadata, and repairs a few malformed dimensions in public exports.

Each 96-pixel PNG includes a transparent six-pixel margin. Run `node --test test/logos.test.mjs` to check the complete catalog, filename manifest and margins.
