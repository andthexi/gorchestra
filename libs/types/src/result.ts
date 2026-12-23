export type Result<Value, Error> = { ok: true; value: Value } | { ok: false; error: Error }

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('uses the exact success and failure shapes and supports discriminant narrowing', () => {
		const success: Result<{ count: number }, 'missing'> = { ok: true, value: { count: 3 } }
		const failure: Result<{ count: number }, 'missing'> = { ok: false, error: 'missing' }

		const describe = (result: Result<{ count: number }, 'missing'>): string => {
			switch (result.ok) {
				case true:
					return `count:${result.value.count}`
				case false:
					return `error:${result.error}`
				default:
					throw new Error('unreachable')
			}
		}

		const undefinedSuccess: Result<undefined, never> = { ok: true, value: undefined }
		const voidSuccess: Result<void, never> = { ok: true, value: undefined }
		const describeSuccess = (result: Result<undefined | void, never>): string => {
			switch (result.ok) {
				case true: {
					const value: undefined | void = result.value
					return `success:${String(value)}`
				}
				case false:
					throw new Error('unexpected failure')
				default:
					throw new Error('unreachable')
			}
		}

		expect(success).toEqual({ ok: true, value: { count: 3 } })
		expect(failure).toEqual({ ok: false, error: 'missing' })
		expect(describe(success)).toBe('count:3')
		expect(describe(failure)).toBe('error:missing')
		expect(describeSuccess(undefinedSuccess)).toBe('success:undefined')
		expect(describeSuccess(voidSuccess)).toBe('success:undefined')
	})
}
