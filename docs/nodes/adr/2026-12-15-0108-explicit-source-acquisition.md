# Explicit Source acquisition

References name their Source explicitly; resolve selects a version while load retrieves an exact version. The resolver validates whole Package mappings and caches exact loads without selector aliases or ordered fallback, so selected provenance remains explicit. Callers and Sources keep configuration registries, references, Source results, and Package export maps stable after handing them to the resolver; it retains the supplied values rather than making defensive copies.
