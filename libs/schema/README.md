# @gorchestra/schema

`@gorchestra/schema` is the generic, validation-only framework for author-authored schema languages. Define `Argument`, `Rule` and `Type` contracts, compile a `Language` into typed factories, validate values without transforming them, and describe/restore schemas through the same language. This package supplies no concrete Gorchestra Type or Rule catalog.

The package root is the public API. Specialized Argument, Rule, Type, Schema and Language modules keep behavior and tests with each responsibility. See `src/language/index.test.ts` for a complete nested-language validation and restore example.
