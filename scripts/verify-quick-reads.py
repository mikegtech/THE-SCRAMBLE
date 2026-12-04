"""Check the two operator-provided Quick receipts against the live reader."""
import datetime
import json
import os
import subprocess
import uuid
from pathlib import Path

root = Path(__file__).resolve().parents[1]
private = root / '.scramble-private'


def main():
    receipts = json.loads((private / 'native-quick-receipts.json').read_text())
    first, second = (str(uuid.UUID(receipts[key])) for key in ('first', 'second'))
    if first == second:
        raise SystemExit('Two different tool receipts are required.')
    now = datetime.datetime.now(datetime.timezone.utc)
    start = int((now - datetime.timedelta(hours=2)).timestamp() * 1000)
    response = subprocess.run([
        'aws', '--region', 'us-east-1', '--no-cli-pager', 'logs', 'filter-log-events',
        '--log-group-name', '/aws/lambda/the-scramble-workshop', '--start-time', str(start),
        '--filter-pattern', '"workshop_mcp_read"', '--output', 'json',
    ], capture_output=True, text=True, timeout=30)
    if response.returncode:
        raise SystemExit('The workshop reader log could not be queried.')
    found = {}
    for event in json.loads(response.stdout)['events']:
        body = event['message'].lstrip()
        begin = body.find('{')
        if begin < 0:
            continue
        try:
            data = json.loads(body[begin:])
        except ValueError:
            continue
        receipt = data.get('readReceipt')
        if data.get('event') == 'workshop_mcp_read' and receipt in {first, second}:
            found.setdefault(receipt, []).append((event['timestamp'], data))
    if any(len(found.get(receipt, [])) != 1 for receipt in (first, second)):
        raise SystemExit('Each Quick receipt must match exactly one reader event. Allow time for CloudWatch delivery.')
    stages = []
    previous_ms = 0
    for key, receipt, time, held, available in [
        ('first', first, '16:03', 18, 0), ('second', second, '16:06', 0, 18),
    ]:
        received_ms, data = found[receipt][0]
        if received_ms <= previous_ms or any(data.get(k) != v for k, v in {
            'sessionId': 'reinvent-workshop', 'capacity': 60, 'checkedIn': 42,
            'demoTime': time, 'activeHolds': held, 'availableSeats': available,
        }.items()):
            raise SystemExit(f'The {key} tool read did not match the expected workshop state.')
        previous_ms = received_ms
        stages.append({'turn': key, 'demoTime': time, 'activeHolds': held, 'availableSeats': available,
                       'readReceipt': receipt, 'backendReadAt': datetime.datetime.fromtimestamp(
                           received_ms / 1000, tz=datetime.timezone.utc).isoformat()})
    os.umask(0o077)
    (private / 'native-quick-verification.json').write_text(json.dumps(stages, indent=2) + '\n')
    print('Both Quick receipts matched live reader events in order for the same workshop.')


if __name__ == '__main__':
    main()
