import type Ajv2020 from 'ajv/dist/2020.js'
import type { AnySchema } from 'ajv/dist/2020.js'
import MissingRefError from 'ajv/dist/compile/ref_error.js'
import { getFullPath, resolveUrl } from 'ajv/dist/compile/resolve.js'
import { unescapeFragment } from 'ajv/dist/compile/util.js'

import type { JSONValue } from '../json'

type ContractSchema = boolean | { readonly [keyword: string]: JSONValue }

function schemaChildren(schema: Exclude<ContractSchema, boolean>): { path: string[]; schema: ContractSchema }[] {
	const children: { path: string[]; schema: ContractSchema }[] = []
	for (const [keyword, value] of Object.entries(schema)) {
		switch (keyword) {
			case '$defs':
			case 'definitions':
			case 'properties':
			case 'patternProperties':
			case 'dependentSchemas':
			case 'dependencies':
				for (const [name, schema] of Object.entries(value as Record<string, ContractSchema | string[]>)) {
					if (!Array.isArray(schema)) children.push({ path: [keyword, name], schema })
				}
				break
			case 'allOf':
			case 'anyOf':
			case 'oneOf':
			case 'prefixItems':
				for (const [index, schema] of (value as ContractSchema[]).entries()) {
					children.push({ path: [keyword, String(index)], schema })
				}
				break
			case 'not':
			case 'if':
			case 'then':
			case 'else':
			case 'items':
			case 'contains':
			case 'additionalProperties':
			case 'propertyNames':
			case 'unevaluatedProperties':
			case 'unevaluatedItems':
			case 'contentSchema':
				children.push({ path: [keyword], schema: value as ContractSchema })
				break
			default:
				break
		}
	}
	return children
}

export function validateSchemaReferences(ajv: Ajv2020, schema: AnySchema) {
	const targets = new Map<string, Set<string>>()
	const anchors = new Set<string>()
	const references: { baseId: string; ref: string }[] = []
	const { uriResolver } = ajv.opts
	const visit = (current: ContractSchema, baseId: string, locations: { resource: string; path: string[] }[]) => {
		if (typeof current !== 'boolean' && current.$id !== undefined) {
			baseId = resolveUrl(uriResolver, baseId, current.$id as string)
			locations = [...locations, { resource: getFullPath(uriResolver, baseId), path: [] }]
		}
		for (const { resource, path } of locations) {
			let paths = targets.get(resource)
			if (!paths) {
				paths = new Set<string>()
				targets.set(resource, paths)
			}
			paths.add(JSON.stringify(path))
		}
		if (typeof current === 'boolean') return
		for (const keyword of ['$anchor', '$dynamicAnchor']) {
			if (current[keyword] !== undefined)
				anchors.add(resolveUrl(uriResolver, baseId, '#' + (current[keyword] as string)))
		}
		for (const keyword of ['$ref', '$dynamicRef', '$recursiveRef']) {
			if (current[keyword] !== undefined) references.push({ baseId, ref: current[keyword] as string })
		}
		for (const child of schemaChildren(current)) {
			visit(
				child.schema,
				baseId,
				locations.map(({ resource, path }) => ({ resource, path: [...path, ...child.path] })),
			)
		}
	}
	visit(schema, '', [{ resource: getFullPath(uriResolver, ''), path: [] }])
	const check = (uri: string) => {
		const parsed = uriResolver.parse(uri)
		const resource = getFullPath(uriResolver, uri)
		const paths = targets.get(resource)
		const { fragment } = parsed
		if (!paths) throw new MissingRefError(uriResolver, '', uri)
		if (!fragment) return parsed
		if (!fragment.startsWith('/')) {
			if (!anchors.has(uriResolver.serialize(parsed))) throw new MissingRefError(uriResolver, '', uri)
			return parsed
		}
		const path = fragment.slice(1).split('/').map(decodeFragment)
		if (!paths.has(JSON.stringify(path))) throw new MissingRefError(uriResolver, '', uri)
		return parsed
	}
	for (const { baseId, ref } of references) check(resolveUrl(uriResolver, baseId, ref))
	ajv.opts.uriResolver = {
		parse: check,
		resolve: (base, ref) => {
			const resolved = uriResolver.resolve(base, ref)
			check(resolved)
			return resolved
		},
		serialize: (component) => uriResolver.serialize(component),
	}
}

function decodeFragment(fragment: string): string {
	try {
		return unescapeFragment(fragment)
	} catch (cause) {
		if (!(cause instanceof URIError)) throw cause
		throw new Error(cause.message, { cause })
	}
}
