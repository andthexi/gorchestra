# Stateless local phases

Node owns stateless prepare, execute and settle wrappers over caller-supplied structural contexts; its authored callback remains run, while the host owns admission and retained evidence. Separating raw execution from settlement permits saved raw outcomes to be processed without repeating business effects.
