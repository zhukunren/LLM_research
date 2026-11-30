"""Fixed risk and institution text, combined with the workspace's adviser signature."""
import json
from pathlib import Path


FIXED_DISCLOSURE = json.loads(
    (Path(__file__).parent / 'assets/client-service/disclosure.json').read_text(encoding='utf-8')
)


def with_fixed_disclosure(content: dict, signature: dict | None = None) -> dict:
    signature = signature or {}
    return {**content, **FIXED_DISCLOSURE, 'adviser': signature.get('adviser', ''), 'license': signature.get('license', '')}


def disclosure_lines(signature: dict | None = None) -> list[str]:
    values = with_fixed_disclosure({}, signature)
    return [f'{label}：{values[key] or "待填写"}' for key, label in (
        ('risk', '风险提示'), ('adviser', '投资顾问'),
        ('license', '投顾执业编码'), ('institution', '执业机构'),
    )]
