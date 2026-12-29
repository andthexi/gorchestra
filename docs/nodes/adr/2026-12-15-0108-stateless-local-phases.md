# Stateless local phases

Node owns stateless admit, prepare, execute, fulfill and attest wrappers over host-supplied cumulative contexts; authored run receives a narrow view derived from execution context. The host owns coordination and retained evidence, advances only after successful phases, and terminalizes lifecycle failures without fabricating downstream results. Separating original requests, admitted/prepared inputs, raw execution, fulfillment and caller attestation permits retained results to be reused without repeating business effects or already-committed transformations.
