import type { NodeReference, PinnedNodeReference, SchemaValue } from '@gorchestra/schema-language'
import { s } from '@gorchestra/schema-language'

import { validationErrorSchema } from '../types'

export const resolutionErrorSchema = s.discriminate('code', {
	validation: validationErrorSchema,
	'not-found': s.object({ code: s.is('not-found'), target: s.in(['source', 'package', 'version', 'node']) }),
	acquisition: s.object({ code: s.is('acquisition'), message: s.string() }),
})
export type ResolutionError = SchemaValue<typeof resolutionErrorSchema>

export type ResolutionResult =
	{ status: 'success'; reference: PinnedNodeReference } | { status: 'failure'; error: ResolutionError }

export interface ReferenceResolver {
	resolve(reference: NodeReference | PinnedNodeReference): Promise<ResolutionResult>
}
