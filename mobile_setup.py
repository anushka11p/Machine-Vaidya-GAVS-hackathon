"""Generate a private workshop CA and HTTPS certificate for same-Wi-Fi Android use."""
import argparse
import hashlib
import ipaddress
import json
import socket
from datetime import datetime,timedelta,timezone
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes,serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID

ROOT=Path(__file__).resolve().parent


def configure(address):
    ip=ipaddress.ip_address(address)
    if not ip.is_private or ip.is_loopback: raise ValueError('Use this computer’s private Wi-Fi IPv4 address.')
    folder=ROOT/'data'/'tls';folder.mkdir(parents=True,exist_ok=True)
    now=datetime.now(timezone.utc)
    keyfile=folder/'ca.key';certfile=folder/'machine-vaidya-ca.crt'
    if keyfile.exists() and certfile.exists():
        ca_key=serialization.load_pem_private_key(keyfile.read_bytes(),password=None);ca=x509.load_pem_x509_certificate(certfile.read_bytes())
        try: ca.extensions.get_extension_for_class(x509.SubjectKeyIdentifier); renew=False
        except x509.ExtensionNotFound: renew=True
    else:
        ca_key=rsa.generate_private_key(public_exponent=65537,key_size=3072)
        renew=True
    if renew:
        name=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'Machine Vaidya Local Workshop CA')])
        ca=(x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(ca_key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now-timedelta(minutes=5)).not_valid_after(now+timedelta(days=365))
            .add_extension(x509.BasicConstraints(ca=True,path_length=0),critical=True)
            .add_extension(x509.SubjectKeyIdentifier.from_public_key(ca_key.public_key()),critical=False)
            .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()),critical=False)
            .add_extension(x509.KeyUsage(digital_signature=True,content_commitment=False,key_encipherment=False,data_encipherment=False,key_agreement=False,key_cert_sign=True,crl_sign=True,encipher_only=False,decipher_only=False),critical=True)
            .sign(ca_key,hashes.SHA256()))
        keyfile.write_bytes(ca_key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
        certfile.write_bytes(ca.public_bytes(serialization.Encoding.PEM))
    key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    cert=(x509.CertificateBuilder().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'Machine Vaidya Workshop')])).issuer_name(ca.subject)
        .public_key(key.public_key()).serial_number(x509.random_serial_number()).not_valid_before(now-timedelta(minutes=5)).not_valid_after(now+timedelta(days=90))
        .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ip),x509.IPAddress(ipaddress.ip_address('127.0.0.1')),x509.DNSName('localhost')]),critical=False)
        .add_extension(x509.BasicConstraints(ca=False,path_length=None),critical=True)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()),critical=False)
        .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()),critical=False)
        .add_extension(x509.KeyUsage(digital_signature=True,content_commitment=False,key_encipherment=True,data_encipherment=False,key_agreement=False,key_cert_sign=False,crl_sign=False,encipher_only=False,decipher_only=False),critical=True)
        .add_extension(x509.ExtendedKeyUsage([x509.oid.ExtendedKeyUsageOID.SERVER_AUTH]),critical=False).sign(ca_key,hashes.SHA256()))
    (folder/'server.key').write_bytes(key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
    (folder/'server.crt').write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    config={'ip':address,'url':f'https://{address}:5443/','certificateUrl':f'http://{address}:5442/machine-vaidya-ca.crt','fingerprintSha256':ca.fingerprint(hashes.SHA256()).hex().upper(),'expiresAt':cert.not_valid_after_utc.isoformat()}
    (ROOT/'data'/'mobile-access.json').write_text(json.dumps(config,indent=2))
    print(json.dumps(config,indent=2)); return config


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--ip',required=True);configure(parser.parse_args().ip)
