# Strict protocol envelopes

Reference and child-identity validation must prevent silent identity changes; payload values use their declared Schemas and pass successful projections onward. Outer Node outcome envelopes are exempt from the former strict-unknown-field requirement: catalog Object validation may discard undeclared envelope fields while preserving separate raw evidence. This simplifies the outcome boundary without relaxing declared payload-value validation or exact reference identity.
