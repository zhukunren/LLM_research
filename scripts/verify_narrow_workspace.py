"""Check the visible edges of the research and screening entry cards in Chromium."""
import argparse

from playwright.sync_api import expect, sync_playwright


def check_entry(root):
    entry = root.locator(".conversation-workspace-empty")
    selectors = [".chat-empty-heading", ".conversation-composer", ".conversation-message-stage"]
    for selector in selectors:
        expect(entry.locator(selector)).to_be_visible()
    # Sample all three edges in the same layout frame, including during rotation.
    top, card, below = entry.evaluate(
        "(entry, selectors) => selectors.map(s => entry.querySelector(s).getBoundingClientRect().toJSON())",
        selectors,
    )
    for box in (card, below):
        assert abs(top["left"] - box["left"]) < 0.5, (top, box)
        assert abs(top["right"] - box["right"]) < 0.5, (top, box)
    assert abs(top["bottom"] - card["top"]) < 0.5, (top, card)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://127.0.0.1:5173")
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for embedded in (False, True):
            options = {"user_agent": "Mozilla/5.0 ????/1.1.1 Electron/31.7.7"} if embedded else {"is_mobile": True, "has_touch": True}
            page = browser.new_page(viewport={"width": 320, "height": 568}, **options)
            root = page.frame_locator(".kairos-desktop-viewport") if embedded else page
            page.goto(f"{args.base_url.rstrip('/')}/#/research/new")
            navigation = root.get_by_role("navigation", name="手机主导航")
            for destination, label in (("研究", "研究要求"), ("选股", "选股要求")):
                navigation.get_by_role("button", name=destination, exact=True).click()
                expect(root.get_by_role("textbox", name=label)).to_be_enabled(timeout=30000)
                for width, height in ((320, 568), (390, 844), (560, 760), (760, 390)):
                    page.set_viewport_size({"width": width, "height": height})
                    expect(navigation).to_be_visible()
                    check_entry(root)
            page.close()
        browser.close()
    print("Narrow entry alignment passed in the phone and embedded layouts.")


if __name__ == "__main__":
    main()
