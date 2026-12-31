# PicoAlias documentation

PicoAlias lets your Traefik nodes obtain Let's Encrypt certificates, through the DNS-01 challenge, for domains whose
DNS you do not administer. Each domain gets one CNAME to a name PicoAlias gives you, and the certificate authority
reads the challenge answer there.

These guides are for the people who use it:

1. [DNS zone setup](dns-zone-setup.md): the one-time delegation of the zone PicoAlias answers for.
2. [Per-project setup](project-setup.md): creating a project and its nodes, minting its API keys, configuring the
   proxy, and onboarding a domain.
3. [Install & configure](installation.md): deploying the service itself, its database, identity provider and
   configuration.
4. [Admin console guide](console-guide.md): using the web console for projects, domains, keys and certificates.
5. [Troubleshooting](troubleshooting.md): what the symptom usually means and how to check it.
