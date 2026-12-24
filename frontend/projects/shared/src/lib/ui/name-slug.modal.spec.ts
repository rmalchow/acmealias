import { TestBed } from "@angular/core/testing";
import { provideHttpClient, withXhr } from "@angular/common/http";
import { provideHttpClientTesting } from "@angular/common/http/testing";
import { HttpTestingController } from "@angular/common/http/testing";
import { DIALOG_DATA, DialogRef } from "./dialog";
import { ApiService } from "../core/api.service";
import { DerivedSlug, NameSlugModalComponent, slugify } from "./name-slug.modal";

describe("slugify", () => {
  it("lower cases and hyphenates the words of a name", () => {
    expect(slugify("ACME Shop")).toBe("acme-shop");
  });

  it("collapses runs of punctuation into a single hyphen", () => {
    expect(slugify("ACME Shop (EU) — staging")).toBe("acme-shop-eu-staging");
  });

  it("leaves no leading or trailing hyphen, so a half-typed name is still a valid slug", () => {
    expect(slugify(" Shop ")).toBe("shop");
    expect(slugify("Shop -")).toBe("shop");
  });

  it("keeps digits and existing hyphens", () => {
    expect(slugify("edge-01")).toBe("edge-01");
  });

  it("does not transliterate: the operator is meant to see that and fix it", () => {
    expect(slugify("München")).toBe("m-nchen");
  });

  it("gives an empty slug for a name with nothing sluggable in it", () => {
    expect(slugify("!!!")).toBe("");
  });
});

describe("DerivedSlug", () => {
  /** What the operator does: one keystroke at a time, and the slug keeps up with each one. */
  function type(pair: DerivedSlug, name: string): void {
    for (let i = 1; i <= name.length; i++) pair.setName(name.slice(0, i));
  }

  it("derives the slug from the name as it is typed", () => {
    const pair = new DerivedSlug();
    type(pair, "ACME Shop");
    expect(pair.slug).toBe("acme-shop");
  });

  it("stops deriving once the operator edits the slug themselves", () => {
    const pair = new DerivedSlug();
    type(pair, "ACME");
    pair.setSlug("shop-eu");

    type(pair, "ACME Shop");
    expect(pair.slug).toBe("shop-eu");
  });

  it("resumes deriving after the slug is emptied, without refilling it on the spot", () => {
    const pair = new DerivedSlug();
    type(pair, "ACME");
    pair.setSlug("shop");
    pair.setSlug("");
    expect(pair.slug).toBe("");

    type(pair, "ACME Shop");
    expect(pair.slug).toBe("acme-shop");
  });

  it("is incomplete until both fields have something in them", () => {
    const pair = new DerivedSlug();
    expect(pair.complete).toBe(false);
    pair.setName("!!!");
    expect(pair.complete).toBe(false); // a name with nothing sluggable in it
    pair.setSlug("shop");
    expect(pair.complete).toBe(true);
  });
});

describe("NameSlugModalComponent", () => {
  const close = vi.fn();
  function build() {
    close.mockReset();
    TestBed.configureTestingModule({
      imports: [NameSlugModalComponent],
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        { provide: DIALOG_DATA, useValue: { path: "/projects" } },
        { provide: DialogRef, useValue: { close } },
      ],
    });
    TestBed.inject(ApiService).setAccount("acc-1");
    const fixture = TestBed.createComponent(NameSlugModalComponent);
    fixture.detectChanges();
    return fixture;
  }

  it("carries the derived pair, so the dialog gets the rule rather than a copy of it", () => {
    const c = build().componentInstance;
    c.pair.setName("ACME Shop");
    expect(c.pair.slug).toBe("acme-shop");
  });

  it("closes with what the service created", () => {
    const c = build().componentInstance;
    c.pair.setName("ACME Shop");
    c.save();
    const req = TestBed.inject(HttpTestingController).expectOne((r) => r.url.endsWith("/projects"));
    expect(req.request.body).toEqual({ slug: "acme-shop", name: "ACME Shop" });
    req.flush({ id: 1, slug: "acme-shop" });
    expect(close).toHaveBeenCalledWith({ id: 1, slug: "acme-shop" });
  });

  it("shows the service's refusal on the slug field and stays open", async () => {
    const fixture = build();
    const c = fixture.componentInstance;
    c.pair.setName("ACME Shop");
    c.save();
    TestBed.inject(HttpTestingController)
      .expectOne((r) => r.url.endsWith("/projects"))
      .flush({ error: "slug already taken" }, { status: 409, statusText: "Conflict" });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(close).not.toHaveBeenCalled();
    const slug: HTMLInputElement = fixture.nativeElement.querySelector('input[name="slug"]');
    expect(slug.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(slug.getAttribute("aria-describedby")!)?.textContent).toContain("taken");
  });
});
