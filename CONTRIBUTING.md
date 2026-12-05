# Contributing

Bug reports and pull requests are welcome. For anything big, open an issue first so we can talk it through.

Before sending a PR:

```sh
npm run build
npx prettier@3 --check "src/**/*.{ts,css}" "*.html"
cd src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

Adding a lyrics source means one file in `src/lyrics/providers/`, an entry in `src/lyrics/index.ts` and its host in `src-tauri/capabilities/default.json`.

Adding a style means a renderer in `src/render/`, then registering it in `src/settings.ts`, `src/main.ts` and `src/settings-page.ts`.
