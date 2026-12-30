# assets/prosemirror.js

The editor of the Knowledge Base is built on [ProseMirror](https://prosemirror.net) (MIT). Atlas has no build step, so the
library is kept as one finished file, `assets/prosemirror.js`. How Atlas uses it is in `assets/page-text.js` (what a text is made of) and `assets/page-editor.js` (keys, buttons, pasting).

To update it, change the versions in `package.json` and run this in the folder, on a build machine:

    npm install --ignore-scripts && npm run build
    (printf '/*! ProseMirror, MIT License, Copyright (C) 2015-2017 by Marijn Haverbeke <marijn@haverbeke.berlin> and others. Built from vendor/prosemirror. */\n'; cat out.js) > ../../assets/prosemirror.js

Commit `package.json`, `package-lock.json` and `assets/prosemirror.js` together.
