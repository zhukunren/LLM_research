"""Check the deployed workspace layout in phone and desktop browser windows."""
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


def check_desktop(page):
    frame = page.frame_locator("iframe[data-desktop-workspace]")
    menu = frame.get_by_role("navigation", name="主菜单")
    research = frame.get_by_role("textbox", name="研究要求")
    expect(research).to_be_enabled(timeout=30000)
    page.keyboard.press("Control+k")
    expect(frame.locator(".quick-navigation")).to_be_visible()
    page.keyboard.press("Escape")
    for width, height in ((320, 568), (760, 390), (1440, 900), (320, 568)):
        page.set_viewport_size({"width": width, "height": height})
        page.wait_for_function("""width => {
            const frame = document.querySelector('iframe[data-desktop-workspace]')
            return frame.contentWindow.innerWidth === Math.max(1280, width)
                && Math.abs(frame.getBoundingClientRect().width - width) < 1
        }""", arg=width)
        expect(menu).to_be_visible()
        expect(frame.get_by_role("tablist", name="工作区标签")).to_be_visible()
        expect(frame.get_by_role("navigation", name="手机主导航")).to_have_count(0)
    menu.get_by_role("button", name="观察池", exact=True).click()
    page.wait_for_function("location.hash.startsWith('#/observation')")
    page.go_back()
    expect(research).to_be_visible()
    page.go_forward()
    expect(menu.get_by_role("button", name="观察池")).to_have_attribute("aria-current", "page")
    page.reload()
    expect(menu.get_by_role("button", name="观察池")).to_have_attribute("aria-current", "page")


def check_compact_tabs(page):
    tablist = page.get_by_role("tablist", name="工作区标签")
    toggle = page.get_by_role("button", name="打开工作导航", exact=True)
    prompt = page.get_by_role("textbox", name="选股要求")
    expect(prompt).to_be_enabled(timeout=30000)
    for width, height in ((320, 568), (390, 844), (760, 390), (835, 1525), (900, 900)):
        page.set_viewport_size({"width": width, "height": height})
        expect(tablist).to_be_visible()
        expect(toggle).to_have_attribute("aria-expanded", "false")
        expect(page.get_by_role("navigation", name="手机主导航")).to_have_count(0)
        page.wait_for_function("w => innerWidth === w && document.documentElement.scrollWidth <= w", arg=width)
        expect(page.locator("body")).to_have_css("zoom", "1")
        expect(prompt).to_have_css("font-size", "16px")
        check_entry(page)
        assert 0 < prompt.bounding_box()["y"] < 240
        assert page.locator(".conversation-composer").bounding_box()["width"] >= min(720, 0.85 * width)

    page.set_viewport_size({"width": 320, "height": 568})
    prompt.fill("保留这份选股草稿")
    toggle.click()
    drawer = page.get_by_role("dialog", name="工作导航")
    drawer.get_by_role("button", name="观察池", exact=True).click()
    expect(drawer).to_have_count(0)
    page.wait_for_function("location.hash.startsWith('#/observation')")
    page.go_back()
    expect(prompt).to_have_value("保留这份选股草稿")

    for _ in range(3):
        page.get_by_role("button", name="新建选股标签").click()
    page.wait_for_function("""() => {
        const strip = document.querySelector('.workspace-tab-list')
        const tab = strip.querySelector('[data-active=true]').getBoundingClientRect()
        const view = strip.getBoundingClientRect()
        return tab.left >= view.left - 1 && tab.right <= view.right + 1
    }""")
    page.set_viewport_size({"width": 1440, "height": 900})
    expect(page.get_by_role("navigation", name="主菜单")).to_be_visible()
    expect(tablist).to_be_visible()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://127.0.0.1:5173")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--responsive", action="store_true", help="Verify the optional phone navigation")
    modes.add_argument("--desktop", action="store_true", help="Verify the fixed-width desktop preview")
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for embedded in (False, True):
            options = {"user_agent": "Mozilla/5.0 ????/1.1.1 Electron/31.7.7"} if embedded else {"is_mobile": True, "has_touch": True}
            page = browser.new_page(viewport={"width": 320, "height": 568}, **options)
            route = "research/new" if args.desktop or args.responsive else "screening/new"
            page.goto(f"{args.base_url.rstrip('/')}/#/{route}")
            if args.desktop:
                check_desktop(page)
                page.close()
                continue
            if not args.responsive:
                check_compact_tabs(page)
                page.close()
                continue
            root = page.frame_locator(".kairos-desktop-viewport") if embedded else page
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
    print("Workspace layout checks passed.")


if __name__ == "__main__":
    main()
