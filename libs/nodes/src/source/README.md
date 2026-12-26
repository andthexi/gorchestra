# Source

`Source` is the abstract provider boundary for Package metadata, exact version metadata and executable Node acquisition. Providers implement six Promise-returning methods:

| Method                                  | Success                   | Not-found target     |
| --------------------------------------- | ------------------------- | -------------------- |
| `listPackages()`                        | Package metadata list     | none                 |
| `getPackage(packageId)`                 | Package metadata          | package              |
| `listVersions(packageId)`               | Version metadata list     | package              |
| `getVersion(packageId, selector?)`      | Selected version metadata | package/version      |
| `listNodes(packageId, version)`         | Node metadata list        | package/version      |
| `getNode(packageId, version, nodeName)` | Node                      | package/version/node |

`SourceResult<Value, Target>` is success with `value`, operation-scoped not-found with `target`, or failure with an `error` string. Only `getVersion` interprets a provider-defined selector; other version-taking methods receive an exact version. Metadata browsing and acquisition do not execute Node behavior.

Source's result pipes require exact envelopes, nonblank unnormalized identities, descriptions and operation-appropriate targets. Successful acquisition admits the real [Node](../node/README.md) class; no replacement object or construction token is introduced.

[NodeResolver](../resolver/README.md) consumes these results and maps lookup/acquisition failures. Concrete catalog/selection behavior belongs to each provider, such as [InMemorySource](../../../sources/inmemory/README.md).

`index.test.ts` owns Source-result constraints. Resolver/provider tests cover their additions rather than duplicating these envelopes.
