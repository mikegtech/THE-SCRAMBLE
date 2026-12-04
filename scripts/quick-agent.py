"""Provision the dedicated Quick agent. Save all Quick references privately."""
import argparse
import json
import os
import secrets
import subprocess
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
private = root / '.scramble-private'


def aws(*args, payload=None):
    command = ['aws', '--region', os.environ.get('AWS_REGION', 'us-east-1'), '--no-cli-pager',
               '--cli-connect-timeout', '8', '--cli-read-timeout', '18', 'quicksight', *args, '--output', 'json']
    if payload is None:
        result = subprocess.run(command, capture_output=True, text=True, timeout=40)
    else:
        with tempfile.NamedTemporaryFile(mode='w', dir=private) as key:
            json.dump(payload, key)
            key.flush()
            command.extend(['--cli-input-json', 'file://' + key.name])
            result = subprocess.run(command, capture_output=True, text=True, timeout=40)
    if result.returncode:
        (private / 'quick-api-error.txt').write_text(result.stderr)
        raise SystemExit(f'{args[0]} failed. See the owner-only Quick API diagnostic.')
    (private / 'quick-api-error.txt').unlink(missing_ok=True)
    return json.loads(result.stdout)


def main():
    args = argparse.ArgumentParser()
    args.add_argument('operation', choices=['setup', 'attach', 'status'])
    args.add_argument('--connector-name', default='Workshop Status OAuth')
    operation = args.parse_args()
    os.umask(0o077)
    private.mkdir(mode=0o700, exist_ok=True)
    owner = os.environ['SCRAMBLE_QUICK_USER_ARN']
    account = owner.split(':')[4]
    marker = private / 'quick-agent.json'
    base = {'AwsAccountId': account, 'Name': 'Scramble Desk'}
    if operation.operation == 'setup':
        agents = aws('list-agents', '--aws-account-id', account)['AgentSummaries']
        named = [r for r in agents if r['Name'] == base['Name']]
        if len(named) > 1:
            raise SystemExit('More than one Scramble Desk agent exists. No changes made.')
        if named:
            if not marker.exists() or json.loads(marker.read_text())['agentId'] != named[0]['AgentId']:
                raise SystemExit('A Scramble Desk agent already exists without a matching local binding. No changes made.')
            agent = named[0]
        else:
            identity = 'scramble-desk-' + secrets.token_hex(6)
            instructions = (root / 'docs/scramble-desk-instructions.md').read_text()
            created = aws('create-agent', payload={**base, 'AgentId': identity, 'AgentLifecycle': 'PUBLISHED',
                'Description': 'Checks the current workshop seat holds and explains standby policy SB-01.',
                'WelcomeMessage': 'Ask if standby can enter. I will read the current workshop record and apply the standby policy.',
                'CustomPromptInput': {'NewPrompt': {'CustomInstructions': instructions}}})
            agent = {'AgentId': identity, 'Arn': created.get('Arn', '')}
            marker.write_text(json.dumps({'agentId': identity, 'arn': agent['Arn']}, indent=2) + '\n')
        lookup = aws('describe-agent', '--aws-account-id', account, '--agent-id', agent['AgentId'])['Agent']
        marker.write_text(json.dumps({'agentId': lookup['AgentId'], 'arn': lookup['Arn'],
                                      'name': lookup['Name'], 'status': lookup['AgentStatus']}, indent=2) + '\n')
        permissions = aws('describe-agent-permissions', '--aws-account-id', account, '--agent-id', lookup['AgentId'])
        owner_actions = ['quicksight:DescribeAgent', 'quicksight:UpdateAgentPermissions', 'quicksight:UpdateAgent',
                         'quicksight:DeleteAgent', 'quicksight:DescribeAgentPermissions']
        existing = next((p['Actions'] for p in permissions.get('Permissions', []) if p['Principal'] == owner), [])
        if not set(owner_actions).issubset(existing):
            aws('update-agent-permissions', payload={'AwsAccountId': account, 'AgentId': lookup['AgentId'],
                'GrantPermissions': [{'Principal': owner, 'Actions': owner_actions}]})
        print('Scramble Desk:', lookup['AgentLifecycle'], lookup['AgentStatus'], 'registered operator authorized')
        return

    agent = json.loads(marker.read_text())
    if operation.operation == 'attach':
        summary = aws('list-action-connectors', '--aws-account-id', account)
        candidates = [item for item in summary['ActionConnectorSummaries'] if item['Name'] == operation.connector_name]
        if len(candidates) != 1:
            raise SystemExit('Expected exactly one matching connector. No changes made.')
        connector = candidates[0]
        status = aws('describe-agent', '--aws-account-id', account, '--agent-id', agent['agentId'])['Agent']
        if status.get('Name') != base['Name']:
            raise SystemExit('The private binding does not point to Scramble Desk. No changes made.')
        if connector['Arn'] not in (status.get('ActionConnectors') or []):
            aws('update-agent', payload={**base, 'AgentId': agent['agentId'], 'ActionConnectorsToAdd': [connector['Arn']]})
    latest = aws('describe-agent', '--aws-account-id', account, '--agent-id', agent['agentId'])['Agent']
    print('Scramble Desk:', latest['AgentLifecycle'], latest['AgentStatus'],
          'connector count:', len(latest.get('ActionConnectors') or []))


if __name__ == '__main__':
    main()
