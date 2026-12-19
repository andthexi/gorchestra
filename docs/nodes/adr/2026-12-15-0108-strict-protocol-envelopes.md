# Strict protocol envelopes

Protocol objects reject unknown fields before normal field validation can strip them. This prevents silent identity or protocol changes while preserving each authored payload Pipe's own acceptance and transformation rules.
