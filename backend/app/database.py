import os
from mysql.connector import pooling
from dotenv import load_dotenv

load_dotenv()

pool_config = {
    "pool_name": "getfitfind_pool",
    "pool_size": 5,
    "host": os.getenv("DB_HOST", "127.0.0.1"),
    "port": int(os.getenv("DB_PORT", 3306)),
    "user": os.getenv("DB_USER", "root"),
    "password": os.getenv("DB_PASSWORD", ""),
    "database": os.getenv("DB_NAME", "getfitfind_db"),
}

if pool_config["port"] == 4000:
    ca_path = os.getenv("DB_SSL_CA", "/etc/ssl/certs/ca-certificates.crt")
    if os.path.exists(ca_path):
        pool_config["ssl_ca"] = ca_path
    pool_config["ssl_verify_cert"] = True

db_pool = pooling.MySQLConnectionPool(**pool_config)

def get_db():
    conn = db_pool.get_connection()
    try:
        yield conn
    finally:
        conn.close()