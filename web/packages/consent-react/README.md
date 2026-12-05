# @rcooler/consent-react

Controlled React administration components for consent settings. Install
`@rcooler/consent-react` with its React, `@rcooler/react-ui`, and
`@rcooler/react-admin` peer dependencies. See `package.json` for supported
versions.

```tsx
import { useState } from "react";
import { ConsentPreview, ConsentSettingsEditor, validSettings } from "@rcooler/consent-react";
import type { ConsentSettingsValue } from "@rcooler/consent-react";
import "@rcooler/consent/consent.css";

function Settings({ initial }: { initial: ConsentSettingsValue }) {
  const [value, setValue] = useState(initial);
  return <>
    <ConsentSettingsEditor value={value} onChange={setValue} locale="en" />
    <ConsentPreview value={value} locale="en" />
    <button disabled={!validSettings(value)}>Save</button>
  </>;
}
```

Connect the save action to your own authenticated administration endpoint. The
host owns validation, persistence, conflict handling, and policy version changes.
The value's optional `vendors` field holds the loading mode and Google options
for the [vendor tags](https://github.com/RCooLeR/consent/blob/main/docs/vendors.md);
persist it with the rest, or the preview and validation will not see it.
`managedServices` allows host-owned declarations to be included in validation
and preview; provide the same list to the editor, preview, and `validSettings`.
The preview uses temporary choices, does not activate services and leaves the
browser's storage and cookies alone. Declaring or deleting a service does not
install or remove its integration on the site.
