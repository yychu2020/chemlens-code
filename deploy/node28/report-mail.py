import json, smtplib, ssl, sys
from email.message import EmailMessage
data = json.loads(sys.stdin.buffer.read().decode('utf-8'))
message = EmailMessage()
message['From'] = data['email']
message['To'] = data['to']
message['Subject'] = data['subject']
message.set_content(data['text'])
host = 'smtp.' + data['email'].split('@')[1].lower()
with smtplib.SMTP_SSL(host, 465, timeout=25, context=ssl.create_default_context()) as smtp:
    smtp.login(data['email'], data['password'])
    smtp.send_message(message)
