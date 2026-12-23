# Types context

`@gorchestra/types` is the private type-only foundation package for reusable TypeScript contracts. It defines `DeepReadonly<T>` as a static view and `Result<Value, Error>` as a discriminated outcome; neither implies runtime protection or behavior. Other libraries do not adopt these types as part of this foundation work.
