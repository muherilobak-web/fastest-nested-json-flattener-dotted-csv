// Thin entrypoint for the JSON flattener.
// All real work lives in the sibling module so the runtime
// never pays the type-stripping cost of a large file here.
// This file only hands control over and does nothing else.
import "./main.mjs";
