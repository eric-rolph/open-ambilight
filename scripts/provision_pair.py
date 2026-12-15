"""Create an offline, short-lived mTLS identity set for a single paired player deployment."""
import argparse
from datetime import datetime, timedelta, timezone
import ipaddress
import json
import os
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID


def provision(folder: Path, host: str, port: int, days: int = 7) -> None:
    address = ipaddress.IPv4Address(host)
    if not any(address in ipaddress.ip_network(n) for n in
               ("127.0.0.0/8", "192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12")):
        raise ValueError("Choose the authority's private IPv4 address or loopback for rehearsal.")
    if not 1024 <= port <= 65535 or not 1 <= days <= 30:
        raise ValueError("Use a port from 1024 to 65535 and a lifetime of 1 to 30 days.")
    now = datetime.now(timezone.utc)
    pem = serialization.Encoding.PEM
    ca_key = ec.generate_private_key(ec.SECP256R1())

    def name(role):
        return x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Open Ambilight pair " + role)])

    def certificate(role, key):
        is_ca = role == "issuer"
        builder = (
            x509.CertificateBuilder()
            .subject_name(name(role)).issuer_name(name("issuer"))
            .public_key(key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(minutes=2)).not_valid_after(now + timedelta(days=days))
            .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
            .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()), critical=False)
            .add_extension(x509.BasicConstraints(is_ca, 0 if is_ca else None), critical=True)
            .add_extension(x509.KeyUsage(not is_ca, False, False, False, False, is_ca, is_ca, False, False),
                           critical=True)
        )
        if not is_ca:
            purpose = ExtendedKeyUsageOID.CLIENT_AUTH
            if role == "authority":
                purpose = ExtendedKeyUsageOID.SERVER_AUTH
                builder = builder.add_extension(x509.SubjectAlternativeName([x509.IPAddress(address)]), critical=False)
            builder = builder.add_extension(x509.ExtendedKeyUsage([purpose]), critical=False)
        return builder.sign(ca_key, hashes.SHA256())

    ca = certificate("issuer", ca_key)
    keys = {role: ec.generate_private_key(ec.SECP256R1()) for role in ("authority", "primary", "backup")}
    issued = {role: certificate(role, key) for role, key in keys.items()}
    # The signing key exists only during provisioning. No renewal or shared private key.
    folder.mkdir(mode=0o700)
    for role, cert in issued.items():
        peers = ("primary", "backup") if role == "authority" else ("authority",)
        identity = {
            "schema": "open-ambilight/pair-tls-1", "role": role,
            "host": host, "port": port, "ca": ca.public_bytes(pem).decode(),
            "pins": {other: issued[other].fingerprint(hashes.SHA256()).hex() for other in peers},
            "cert": cert.public_bytes(pem).decode(),
            "key": keys[role].private_bytes(pem, serialization.PrivateFormat.PKCS8,
                                           serialization.NoEncryption()).decode(),
        }
        fd = os.open(folder / (role + ".pair-tls.json"), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as file:
            json.dump(identity, file, indent=2)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("new_folder", type=Path)
    parser.add_argument("--host", required=True, help="Exact private IPv4 of the authority")
    parser.add_argument("--port", type=int, default=5195)
    parser.add_argument("--days", type=int, default=7)
    opts = parser.parse_args()
    provision(opts.new_folder, opts.host, opts.port, opts.days)
    print("Three private identities created. Restrict access to each role's file and use separate run tickets.")
