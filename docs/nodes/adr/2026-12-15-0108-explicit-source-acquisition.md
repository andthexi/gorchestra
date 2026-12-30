# Explicit Source acquisition

References name their Source explicitly. Resolution checks Source-owned version metadata and returns a pin without acquiring executable code: free references select a version, while existing pins reject a different returned version. Keeping resolution separate from loading allows reference preflight without fetching code; it does not establish the named Node's existence or successful acquisition. Exact loading acquires the Node at the captured identity without version selection or fallback Sources. The resolver privately caches only successfully validated Nodes by Source, Package, exact version and Node name, sharing identical in-flight loads but not metadata, selectors, absence, failures or caller-specific reference objects. Callers and Sources keep configuration, catalogs, results and Node instances stable after handoff; required Pipe defaulting is not defensive copying.

Node-instance validation confirms only the instance criterion, not constructor establishment, member integrity, or safety to execute an arbitrary prototype-shaped value.

### Superseded API and cache history

The earlier `Source.resolve`/`Source.load` API acquired whole Package mappings and cached them by exact Package version without selector aliases or ordered fallback. That contract is superseded by the metadata methods and exact Node acquisition described above; whole-Package acquisition is no longer current behavior. The original record is retained here as decision history, not as an implementation description:

> References name their Source explicitly; resolve selects a version while load retrieves an exact version. The resolver validates whole Package mappings and caches exact loads without selector aliases or ordered fallback, so selected provenance remains explicit. Callers and Sources keep configuration registries, references, Source results, and Package export maps stable after handing them to the resolver; it retains the supplied values rather than making defensive copies.
