import type { Assert as _Assert, Equal as _Equal } from './type-assertions.js'

export type Result<Value, Error> = { ok: true; value: Value } | { ok: false; error: Error }

type _Success = Extract<Result<{ count: number }, 'missing'>, { ok: true }>
type _Failure = Extract<Result<{ count: number }, 'missing'>, { ok: false }>

type _Checks = [
	_Assert<
		_Equal<
			Result<{ count: number }, 'missing'>,
			{ ok: true; value: { count: number } } | { ok: false; error: 'missing' }
		>
	>,
	_Assert<_Equal<_Success, { ok: true; value: { count: number } }>>,
	_Assert<_Equal<_Failure, { ok: false; error: 'missing' }>>,
	_Assert<_Equal<Result<undefined, never>, { ok: true; value: undefined } | { ok: false; error: never }>>,
	_Assert<_Equal<Result<void, never>, { ok: true; value: void } | { ok: false; error: never }>>,
	_Assert<
		_Equal<
			Result<'ready' | 'paused', 'missing' | 'denied'>,
			{ ok: true; value: 'ready' | 'paused' } | { ok: false; error: 'missing' | 'denied' }
		>
	>,
	_Assert<_Equal<Result<{ count: number }, 'missing'>['ok'], true | false>>,
	_Assert<_Equal<_Success['value'], { count: number }>>,
]
