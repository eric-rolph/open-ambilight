"""Run two real Director requests around the simulated touring revision.

Provide a local llama.cpp server executable and a GGUF. No provider config,
show files, browser, physical outputs, downloads or existing servers required.
"""
import argparse
from contextlib import contextmanager
import hashlib
import http.client
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
from threading import Timer
from time import monotonic, sleep

from ai_director import direct
from cross_read_mvr import ROOT, verify_nightfall_return
from model_providers import _unique_fields


@contextmanager
def owned(command, **options):
    process = subprocess.Popen(command, cwd=ROOT, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0), **options)
    try:
        yield process
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
        for stream in (process.stdin, process.stdout):
            if stream:
                stream.close()


@contextmanager
def inference(server, model):
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        port = listener.getsockname()[1]
    key = secrets.token_hex(32)
    alias = 'nightfall-' + secrets.token_hex(8)
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(('LLAMA_', 'HF_'))}
    env.update(LLAMA_API_KEY=key, HF_HUB_OFFLINE='1')
    command = [server, '--model', model, '--offline', '--host', '127.0.0.1', '--port', str(port),
               '--alias', alias, '--no-webui', '--no-mmproj', '--parallel', '1', '--ctx-size', '4096',
               '--threads', '3', '--threads-batch', '3', '--gpu-layers', '0', '--seed', '11']
    with owned(command, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as proc:
        def call(path, payload=None):
            if proc.poll() is not None:
                raise RuntimeError(f'Local server exited with {proc.returncode}. Check executable and model.')
            client = http.client.HTTPConnection('127.0.0.1', port, timeout=120 if payload else 3)
            try:
                headers = {'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'}
                client.request('POST' if payload else 'GET', path, json.dumps(payload) if payload else None, headers)
                response = client.getresponse()
                if response.status == 503 and payload is None:
                    return None
                if response.status != 200:
                    raise RuntimeError(f'Local server returned HTTP {response.status} on {path}.')
                data = response.read(65537)
                if len(data) > 65536:
                    raise ValueError('Unexpectedly large local response.')
                return json.loads(data, object_pairs_hook=_unique_fields)
            finally:
                client.close()

        deadline = monotonic() + 90
        while monotonic() < deadline:
            try:
                models = call('/v1/models')
            except (ConnectionError, TimeoutError):
                models = None
            if models is not None:
                if not any(item['id'] == alias for item in models['data']):
                    raise RuntimeError('Unexpected local server identity.')
                break
            sleep(.25)
        else:
            raise TimeoutError('Local model was not ready.')

        def complete(payload):
            if payload['model'] != alias or payload['response_format']['json_schema']['name'] != 'production_rescore':
                raise ValueError('Only the two production style requests may run here.')
            reply = call('/v1/chat/completions', payload)
            choice, = reply['choices']
            if choice['finish_reason'] != 'stop' or choice['message'].get('refusal'):
                raise ValueError('Model did not finish the JSON.')
            return json.loads(choice['message']['content'], object_pairs_hook=_unique_fields)
        yield alias, complete


def request_line(studio):
    # A stalled Studio must not hold the model open waiting for its next brief.
    timeout = Timer(90, studio.kill)
    timeout.start()
    try:
        line = studio.stdout.readline(32768)
    finally:
        timeout.cancel()
        timeout.join()
    if not line.endswith('\n'):
        raise RuntimeError('Missing Studio Director request.')
    return json.loads(line, object_pairs_hook=_unique_fields)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--server', required=True, type=Path)
    parser.add_argument('--gguf', required=True, type=Path)
    parser.add_argument('--full', action='store_true', help='Compare all 7,309 frames instead of the first 641')
    parser.add_argument('--out', required=True, type=Path, help='New folder for synthetic plots and evidence')
    args = parser.parse_args()
    server, model = args.server.resolve(strict=True), args.gguf.resolve(strict=True)
    if not server.is_file() or not model.is_file() or model.suffix.lower() != '.gguf':
        parser.error('Supply an executable and one local GGUF file.')
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    with model.open('rb') as weights, server.open('rb') as binary:
        evidence = dict(model=model.name, sha256=hashlib.file_digest(weights, 'sha256').hexdigest(),
                        serverSha256=hashlib.file_digest(binary, 'sha256').hexdigest(), requests=[])
    command = ['node', 'node_modules/jiti/lib/jiti-cli.mjs', 'scripts/nightfall_return.ts', '--director', '--out', out]
    if args.full:
        command.append('--full')
    with owned(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding='utf-8') as studio:
        with inference(server, model) as (name, complete):
            for _ in range(2):
                data = request_line(studio)
                if data.get('task') != 'plan' or not data['context'].startswith('Production rescore v1'):
                    raise ValueError('Unexpected Studio request.')
                start = monotonic()
                answer = direct(data, complete=complete, override=name)
                record = dict(brief=data['brief'], contextSha256=hashlib.sha256(data['context'].encode()).hexdigest(),
                              answer=answer, seconds=round(monotonic() - start, 3))
                evidence['requests'].append(record)
                print(json.dumps(record), flush=True)
                studio.stdin.write(json.dumps(answer) + '\n')
                studio.stdin.flush()
        output, _ = studio.communicate(timeout=600 if args.full else 120)
        if studio.returncode != 0:
            raise RuntimeError('Studio rejected the rehearsal. No fallback commands were substituted.')
        evidence['studio'] = json.loads(output, object_pairs_hook=_unique_fields)
    if hashlib.sha256((out / 'approved.show.json').read_bytes()).hexdigest() != evidence['studio']['approvedSha256']:
        raise RuntimeError('The approved file differs from the rehearsed show.')
    if evidence['studio'] != json.loads((out / 'rehearsal.json').read_bytes(), object_pairs_hook=_unique_fields):
        raise RuntimeError('The saved rehearsal does not match the Studio report.')
    evidence['drawing'] = verify_nightfall_return(*((out / (p + '.mvr')).read_bytes()
                                                    for p in ('base', 'incoming', 'approved')))
    with (out / 'verified.json').open('x', encoding='utf-8') as report:
        json.dump(evidence, report, indent=2)
    print(json.dumps(evidence['drawing']))


if __name__ == '__main__':
    main()
