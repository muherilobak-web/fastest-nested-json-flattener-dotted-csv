[![make.fun · u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![rank](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/muherilobak-web/fastest-nested-json-flattener-dotted-csv/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![reward](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/muherilobak-web/fastest-nested-json-flattener-dotted-csv/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)

# Fastest Nested JSON Flattener to Dotted CSV

`main.ts` is a one-line entry that imports `main.mjs` (keeping the
program in a plain `.mjs` file avoids Node's TypeScript type-stripping
cost on the whole program). `main.mjs` reads the single JSON file in
the input directory (an array of
row objects), flattens nested plain objects into dotted column names,
sorts the columns in JavaScript's default string order, and writes CSV
(LF line endings, quoting only fields that contain a comma, double
quote, LF, or CR).

It scans the input text once instead of building an object graph:
numbers and arrays are copied verbatim (the input guarantees both are
already written exactly as `JSON.stringify` writes them, apart from
whitespace between tokens inside arrays), strings without escapes are
sliced out directly, and escaped strings are decoded individually.
Cells are stored sparsely and emitted with cached comma runs for empty
gaps.

## Run

```sh
MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output node main.ts
```

The input directory must contain one `<id>.in` file; the result is
written to `<id>.out` in the output directory. Both environment
variables fall back to `/input` and `/output` when unset. Node.js 22,
standard library only, no network.

## License

MIT — see `LICENSE`.
