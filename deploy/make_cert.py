"""Make the HTTPS certificate that lets other devices on your network use Trajectory Hub.

Creates (in .certs/ by default):
  ca.pem / ca.crt   a small certificate authority for this computer: install ca.crt once on each
                    phone or computer and the browser trusts the site (no warning)
  ca-key.pem        the authority's private key (keep it private; never copy it to other devices)
  cert.pem, key.pem the site's certificate and key, used by `server.py --tls`

The certificate covers this computer's name, <name>.local, localhost and its current network
addresses. Run it again whenever the computer's IP address or name changes, or every two years;
the authority is reused, so devices that already trust it keep working.

Needs the `cryptography` package:  pip install cryptography
Usage:  python deploy/make_cert.py [--name extra.host.name] [--ip 192.168.1.50] [--out .certs]
"""
import argparse
import contextlib
import datetime as dt
import ipaddress
import os
import socket
import sys

try:
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID
except ImportError:
    sys.exit('This needs the cryptography package. Install it with:  python -m pip install cryptography')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DAYS = 825              # the longest Apple devices accept for a locally trusted certificate


def lan_addresses():
    ips = set()
    with contextlib.suppress(OSError):
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    with contextlib.suppress(OSError), socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as u:
        u.connect(('192.0.2.1', 9))      # picks the outgoing interface; nothing is sent
        ips.add(u.getsockname()[0])
    return sorted(ip for ip in ips if not ip.startswith(('127.', '169.254.')))


def write(path, data, private=False):
    with open(path, 'wb') as f:
        f.write(data)
    if private and os.name != 'nt':
        os.chmod(path, 0o600)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--name', action='append', default=[], help='another host name to include (repeatable)')
    ap.add_argument('--ip', action='append', default=[], help='another IP address to include (repeatable)')
    ap.add_argument('--out', default=os.path.join(ROOT, '.certs'), help='output folder (default: .certs)')
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    now = dt.datetime.now(dt.timezone.utc)
    host = socket.gethostname().split('.')[0]

    # 1. the certificate authority (reused if it already exists)
    ca_cert_p, ca_key_p = os.path.join(args.out, 'ca.pem'), os.path.join(args.out, 'ca-key.pem')
    if os.path.exists(ca_cert_p) and os.path.exists(ca_key_p):
        ca_key = serialization.load_pem_private_key(open(ca_key_p, 'rb').read(), None)
        ca_cert = x509.load_pem_x509_certificate(open(ca_cert_p, 'rb').read())
        print(f'Reusing the certificate authority in {args.out}')
    else:
        ca_key = ec.generate_private_key(ec.SECP256R1())
        name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, f'Trajectory Hub local CA ({host})'),
                          x509.NameAttribute(NameOID.ORGANIZATION_NAME, 'Trajectory Hub')])
        ca_cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(ca_key.public_key())
                   .serial_number(x509.random_serial_number())
                   .not_valid_before(now - dt.timedelta(hours=1)).not_valid_after(now + dt.timedelta(days=3650))
                   .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
                   .add_extension(x509.KeyUsage(digital_signature=True, key_cert_sign=True, crl_sign=True, content_commitment=False,
                                                key_encipherment=False, data_encipherment=False, key_agreement=False,
                                                encipher_only=False, decipher_only=False), critical=True)
                   .add_extension(x509.SubjectKeyIdentifier.from_public_key(ca_key.public_key()), critical=False)
                   .sign(ca_key, hashes.SHA256()))
        write(ca_key_p, ca_key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                             serialization.NoEncryption()), private=True)
        write(ca_cert_p, ca_cert.public_bytes(serialization.Encoding.PEM))
        print(f'Created a new certificate authority in {args.out}')
    write(os.path.join(args.out, 'ca.crt'), ca_cert.public_bytes(serialization.Encoding.PEM))

    # 2. the site certificate
    names = list(dict.fromkeys([host, f'{host}.local', 'localhost', *args.name]))
    ips = list(dict.fromkeys(['127.0.0.1', *lan_addresses(), *args.ip]))
    san = [x509.DNSName(n) for n in names] + [x509.IPAddress(ipaddress.ip_address(i)) for i in ips] + [x509.IPAddress(ipaddress.ip_address('::1'))]
    key = ec.generate_private_key(ec.SECP256R1())
    cert = (x509.CertificateBuilder()
            .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, host)]))
            .issuer_name(ca_cert.subject).public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - dt.timedelta(hours=1)).not_valid_after(now + dt.timedelta(days=DAYS))
            .add_extension(x509.SubjectAlternativeName(san), critical=False)
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
            .add_extension(x509.KeyUsage(digital_signature=True, key_encipherment=False, content_commitment=False, data_encipherment=False,
                                         key_agreement=False, key_cert_sign=False, crl_sign=False, encipher_only=False,
                                         decipher_only=False), critical=True)
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
            .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
            .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()), critical=False)
            .sign(ca_key, hashes.SHA256()))
    write(os.path.join(args.out, 'key.pem'), key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                                               serialization.NoEncryption()), private=True)
    # the site certificate followed by the authority, so browsers get the whole chain
    write(os.path.join(args.out, 'cert.pem'), cert.public_bytes(serialization.Encoding.PEM) + ca_cert.public_bytes(serialization.Encoding.PEM))
    print(f'Site certificate valid until {cert.not_valid_after_utc:%d %b %Y} for: {", ".join(names + ips)}')
    print(f'Install {os.path.join(args.out, "ca.crt")} on each device (or open https://<this computer>/ca.crt there) to trust it.')


if __name__ == '__main__':
    main()
