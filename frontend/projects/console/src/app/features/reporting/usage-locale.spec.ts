import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ApiService } from '@picoalias/shared';
import { isoDate, ProjectUsagePanelComponent } from './project-usage-panel.component';
import { KIT_MESSAGES, SHARED_MESSAGES, provideLocale } from '@picoalias/shared';
import { CONSOLE_MESSAGES } from '../../messages';

provideLocale(KIT_MESSAGES, SHARED_MESSAGES, CONSOLE_MESSAGES);

/**
 * The range control's words, which once arrived in Chinese on a deployed console: ng-zorro's range
 * picker fell back to its compiled-in zh_CN locale. The control is two native date inputs now, with
 * their labels spelled out, so no locale is involved — this keeps it that way.
 */
describe('the usage panel’s date range', () => {
  function create() {
    TestBed.configureTestingModule({
      imports: [ProjectUsagePanelComponent],
      providers: [provideHttpClient(withXhr()), provideHttpClientTesting()],
    });
    TestBed.inject(ApiService).setAccount('00000000-0000-7000-8000-0000000000a1');
    const fixture = TestBed.createComponent(ProjectUsagePanelComponent);
    fixture.componentRef.setInput('projectId', '7');
    fixture.detectChanges();
    return fixture;
  }

  it('labels its two ends From and To, in English', () => {
    const fixture = create();
    TestBed.inject(HttpTestingController)
      .expectOne((r) => r.url.includes('/usage'))
      .flush({ recorded: true, buckets: [] });
    fixture.detectChanges();

    const labels: string[] = Array.from(fixture.nativeElement.querySelectorAll('app-date-range label') as NodeListOf<HTMLLabelElement>).map(
      (l) => l.textContent?.trim() ?? '',
    );
    expect(labels).toEqual(['From', 'To']);
    const inputs = fixture.nativeElement.querySelectorAll('app-date-range input[type="date"]');
    expect(inputs.length).toBe(2);
  });

  it('asks for the last 30 days as local calendar dates', () => {
    create();
    const req = TestBed.inject(HttpTestingController).expectOne((r) => r.url.includes('/usage'));
    expect(req.request.params.get('from')).toBe(isoDate(new Date(Date.now() - 29 * 86_400_000)));
    expect(req.request.params.get('to')).toBe(isoDate(new Date()));
    expect(req.request.params.get('bucket')).toBe('day');
    req.flush({ recorded: false, buckets: [] });
  });

  it('shows no controls and one muted line while nothing has been recorded', () => {
    const fixture = create();
    TestBed.inject(HttpTestingController)
      .expectOne((r) => r.url.includes('/usage'))
      .flush({ recorded: false, buckets: [] });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-date-range')).toBeNull();
    expect(fixture.nativeElement.querySelector('.kit-seg')).toBeNull();
    expect(fixture.nativeElement.querySelector('p.kit-empty').textContent.trim()).toBe('No attempts yet.');
  });
});
