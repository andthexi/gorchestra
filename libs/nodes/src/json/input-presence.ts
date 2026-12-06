import { PipeError, v, type Pipe } from 'valleyed'

export function inputPresence<T>(shape: Pipe<T, T>): Pipe<T, T> {
	const validate = v.compile(shape, { allErrors: true })
	return v.define<T, T>((value) => {
		if (
			typeof value === 'object' &&
			value !== null &&
			Object.hasOwn(value, 'input') &&
			Reflect.get(value, 'input') === undefined
		)
			return PipeError.root('Supplied input must not be undefined', undefined, 'input')
		const result = validate(value)
		return result instanceof PipeError ? result : value
	})
}
