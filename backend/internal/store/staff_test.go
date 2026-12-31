package store

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"testing"
	"time"

	"git.rand0m.me/share/picoalias/backend/internal/model"
)

// The staff log is append-only to the application, exactly like the audit
// trail (staff-activity D8, task 2.3).
func TestIntegrationStaffReadsRefuseUpdateAndDelete(t *testing.T) {
	db, _ := scopedDB(t)
	ctx := context.Background()

	r := model.StaffRead{ActorSubject: "s", ActorName: "Staff", View: "domains", Params: json.RawMessage(`{"days":"30"}`)}
	if err := RecordStaffRead(ctx, db, &r); err != nil {
		t.Fatalf("record: %v", err)
	}
	if err := db.Exec("update staff_reads set actor_name = 'tampered'").Error; err == nil {
		t.Error("UPDATE on staff_reads was accepted; the staff log is rewritable")
	}
	if err := db.Exec("delete from staff_reads where id = ?", r.ID).Error; err == nil {
		t.Error("DELETE on staff_reads was accepted; the staff log is erasable")
	}
	if err := db.Exec("delete from staff_reads where false").Error; err == nil {
		t.Error("DELETE matching no rows was accepted")
	}
	if err := db.Exec("truncate staff_reads").Error; err == nil {
		t.Error("TRUNCATE on staff_reads was accepted")
	}
	var got model.StaffRead
	if err := db.First(&got, "id = ?", r.ID).Error; err != nil {
		t.Fatalf("re-read: %v", err)
	}
	if got.ActorName != "Staff" {
		t.Errorf("actor_name = %q after the refused UPDATE", got.ActorName)
	}
}

func TestTextFilterANDsPartsAndORsColumns(t *testing.T) {
	sql, args := textFilter("  acme  Shop ", "a", "b")
	if sql != `(a ILIKE ? ESCAPE '\' OR b ILIKE ? ESCAPE '\') AND (a ILIKE ? ESCAPE '\' OR b ILIKE ? ESCAPE '\')` {
		t.Errorf("sql = %s", sql)
	}
	if len(args) != 4 || args[0] != "%acme%" || args[2] != "%Shop%" {
		t.Errorf("args = %v", args)
	}
	if sql, args := textFilter("   ", "a"); sql != "" || args != nil {
		t.Errorf("blank q = %q %v, want no filter", sql, args)
	}
	// LIKE metacharacters typed by a person are literal.
	if _, args := textFilter("50%_off", "a"); args[0] != `%50\%\_off%` {
		t.Errorf("escaped = %v", args[0])
	}
}

func TestOrderByWhitelistsAndBreaksTies(t *testing.T) {
	specs := map[string]sortSpec{"use": {expr: "challenges", desc: true}, "name": {expr: "names[1]"}}
	got, err := orderBy(StaffSort{}, specs, "use", "alias_id")
	if err != nil || got != "challenges DESC NULLS LAST, alias_id DESC" {
		t.Errorf("default = %q, %v", got, err)
	}
	got, err = orderBy(StaffSort{Key: "use", Dir: "asc"}, specs, "use", "alias_id")
	if err != nil || !strings.HasPrefix(got, "challenges ASC") || !strings.HasSuffix(got, "alias_id ASC") {
		t.Errorf("asc = %q, %v", got, err)
	}
	if _, err := orderBy(StaffSort{Key: "challenges; drop table x"}, specs, "use", "id"); !errors.Is(err, ErrStaffInvalid) {
		t.Errorf("unknown sort err = %v, want ErrStaffInvalid", err)
	}
	if _, err := orderBy(StaffSort{Key: "use", Dir: "sideways"}, specs, "use", "id"); !errors.Is(err, ErrStaffInvalid) {
		t.Errorf("bad dir err = %v, want ErrStaffInvalid", err)
	}
	for _, d := range []int{7, 30, 90} {
		if CheckStaffPeriod(d) != nil {
			t.Errorf("period %d refused", d)
		}
	}
	if !errors.Is(CheckStaffPeriod(14), ErrStaffInvalid) {
		t.Error("period 14 accepted")
	}
}

// Reads by one member of staff about one account, person or domain are one
// entry of the log while no pause between them is longer than five minutes,
// listing the views; reads of a list are runs of identical consecutive reads.
func TestIntegrationStaffReadsMergeReadsAboutOneTarget(t *testing.T) {
	db, sc := scopedDB(t)
	ctx := context.Background()
	acc := sc.AccountID()
	other := model.NewID()
	base := time.Now().UTC().Add(-time.Hour)
	at := func(min float64) time.Time { return base.Add(time.Duration(min * float64(time.Minute))) }
	rec := func(actor, view string, when time.Time, account *model.ID, params string) {
		t.Helper()
		r := model.StaffRead{ActorSubject: actor, ActorName: actor, View: view, OccurredAt: when,
			TargetAccountID: account, Params: json.RawMessage(params)}
		if err := RecordStaffRead(ctx, db, &r); err != nil {
			t.Fatal(err)
		}
	}
	// Ada opens the account and walks its tabs; Bob reads a list in between.
	rec("ada", "account", at(0), &acc, `{}`)
	rec("ada", "domains", at(0.1), &acc, `{"account":"x"}`)
	rec("bob", "domains", at(1), nil, `{}`)
	rec("ada", "account-members", at(2), &acc, `{}`)
	rec("ada", "changes", at(6.5), &acc, `{}`) // 4.5 minutes later: still the same look
	rec("ada", "account", at(12), &acc, `{}`)  // 5.5 minutes later: a new look
	rec("ada", "account", at(12.2), &other, `{}`)
	rec("bob", "domains", at(13), nil, `{}`)
	rec("bob", "domains", at(13.5), nil, `{"offset":"25"}`) // paging: the same list

	rows, total, err := StaffReads(ctx, db, StaffReadFilter{Page: StaffPage{Limit: 25}})
	if err != nil {
		t.Fatal(err)
	}
	got := []string{}
	for _, r := range rows {
		got = append(got, r.ActorSubject+":"+strings.Join(r.Views, "+")+"x"+strconv.FormatInt(r.Times, 10))
	}
	want := "bob:domainsx2 ada:accountx1 ada:accountx1 ada:account+domains+account-members+changesx4 bob:domainsx1"
	if strings.Join(got, " ") != want || total != 5 {
		t.Errorf("entries = %v (total %d)\nwant      %s", got, total, want)
	}
	if last := rows[3]; len(rows) == 5 && (last.FirstAt.Sub(at(0)).Abs() > time.Millisecond || last.OccurredAt.Sub(at(6.5)).Abs() > time.Millisecond) || last.View != "changes" {
		t.Errorf("the merged look spans %v..%v, newest view %s", last.FirstAt, last.OccurredAt, last.View)
	}

	// Asked about the account: its two looks.
	rows, _, err = StaffReads(ctx, db, StaffReadFilter{Account: &acc, Page: StaffPage{Limit: 25}})
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || rows[0].Times != 1 || rows[1].Times != 4 {
		t.Errorf("about the account = %+v", rows)
	}
}
