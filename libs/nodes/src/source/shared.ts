import { v } from 'valleyed'

import { Node } from '../node/index.js'
import type { AnyNode } from '../node/index.js'
import { nonblankStringPipe, strictObjectPipe } from '../protocol/shared.js'

const packageMetadataPipe = strictObjectPipe({
	id: nonblankStringPipe,
	description: v.string(),
	defaultVersion: nonblankStringPipe,
})
const packageVersionMetadataPipe = strictObjectPipe({ version: nonblankStringPipe, description: v.string() })
const nodeMetadataPipe = strictObjectPipe({ name: nonblankStringPipe, description: v.string() })
const nodePipe = v.instanceOf<AnyNode>(Node as unknown as abstract new (...args: unknown[]) => AnyNode)
const nodeSuccessPipe = strictObjectPipe({ status: v.eq('success'), value: nodePipe })
const sourceFailurePipe = strictObjectPipe({ status: v.eq('failure'), error: v.string() })
const notFoundPackagePipe = strictObjectPipe({ status: v.eq('not-found'), target: v.in(['package']) })
const notFoundPackageVersionPipe = strictObjectPipe({ status: v.eq('not-found'), target: v.in(['package', 'version']) })
const notFoundPackageVersionNodePipe = strictObjectPipe({
	status: v.eq('not-found'),
	target: v.in(['package', 'version', 'node']),
})
const packageMetadataSuccessPipe = strictObjectPipe({ status: v.eq('success'), value: packageMetadataPipe })
const packageVersionMetadataSuccessPipe = strictObjectPipe({
	status: v.eq('success'),
	value: packageVersionMetadataPipe,
})
const packageMetadataListSuccessPipe = strictObjectPipe({
	status: v.eq('success'),
	value: v.array(packageMetadataPipe),
})
const packageVersionMetadataListSuccessPipe = strictObjectPipe({
	status: v.eq('success'),
	value: v.array(packageVersionMetadataPipe),
})
const nodeMetadataListSuccessPipe = strictObjectPipe({ status: v.eq('success'), value: v.array(nodeMetadataPipe) })

const listPackagesResultPipe = v.discriminate((result) => result.status, {
	success: packageMetadataListSuccessPipe,
	failure: sourceFailurePipe,
})
const getPackageResultPipe = v.discriminate((result) => result.status, {
	success: packageMetadataSuccessPipe,
	'not-found': notFoundPackagePipe,
	failure: sourceFailurePipe,
})
const listVersionsResultPipe = v.discriminate((result) => result.status, {
	success: packageVersionMetadataListSuccessPipe,
	'not-found': notFoundPackagePipe,
	failure: sourceFailurePipe,
})
const getVersionResultPipe = v.discriminate((result) => result.status, {
	success: packageVersionMetadataSuccessPipe,
	'not-found': notFoundPackageVersionPipe,
	failure: sourceFailurePipe,
})
const listNodesResultPipe = v.discriminate((result) => result.status, {
	success: nodeMetadataListSuccessPipe,
	'not-found': notFoundPackageVersionPipe,
	failure: sourceFailurePipe,
})
const getNodeResultPipe = v.discriminate((result) => result.status, {
	success: nodeSuccessPipe,
	'not-found': notFoundPackageVersionNodePipe,
	failure: sourceFailurePipe,
})

export {
	getNodeResultPipe,
	getPackageResultPipe,
	getVersionResultPipe,
	listNodesResultPipe,
	listPackagesResultPipe,
	listVersionsResultPipe,
}
