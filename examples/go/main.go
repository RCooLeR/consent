// This example uses non-durable memory storage and is intended for local use.
// Production hosts implement ReceiptStore using their existing database.
package main

import (
	"context"
	"crypto/rand"
	"log"
	"net/http"
	"time"

	"github.com/RCooLeR/consent"
	"github.com/RCooLeR/consent/browser"
	"github.com/RCooLeR/consent/httpapi"
	"github.com/RCooLeR/consent/memorystore"
)

func main() {
	policy := consent.Policy{
		SchemaVersion: consent.SchemaVersion, Site: "go-example", Epoch: rand.Text(), Version: 1,
		RememberUntilChange: true, ExpiresAfterDays: 180, RetentionDays: 365,
		Notices: map[string]consent.Notice{
			"en": {Title: "Your privacy", Description: "This example records your preference choices locally on this server. No external services are enabled.", PrivacyURL: "/privacy"},
			"uk": {Title: "Ваша приватність", Description: "Цей приклад зберігає ваш вибір на цьому сервері. Зовнішні сервіси не ввімкнені.", PrivacyURL: "/privacy"},
		}, Services: []consent.Service{},
		// Declared so that both footer links show locally. A real site relies on
		// trusted location, or declares the profiles which apply to it.
		Regional: &consent.RegionalPolicy{RulesVersion: consent.RegionalRulesVersion, ApplicableProfiles: []string{"us-ca"}},
	}
	store := memorystore.New()
	if err := store.ActivatePolicy(policy); err != nil {
		log.Fatal(err)
	}
	api, err := httpapi.New(httpapi.Options{
		Origin: "http://localhost:8080", Store: store,
		ConfigProvider: consent.ConfigProviderFunc(func(context.Context) (consent.Config, error) {
			return consent.Config{Enabled: true, Policy: policy, AllowedServices: []string{}}, nil
		}),
	})
	if err != nil {
		log.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.Handle("/consent/", api)
	mux.Handle("/consent/assets/", http.StripPrefix("/consent/assets", browser.Assets()))
	mux.HandleFunc("GET /privacy", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte("Local demonstration only. Receipts are held in memory until restart. No IP addresses or browser fingerprints are recorded."))
	})
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Consent Go example</title><link rel="stylesheet" href="/consent/assets/consent.css"><script defer src="/consent/assets/consent.js" data-consent-config="/consent/config" data-consent-locale="en"></script><main><h1>Reusable consent, embedded in Go</h1><p>The page remains available independently of the consent controls. Choose preferences using the banner or the links in the footer.</p><p>This local example uses memory storage and activates no external services.</p></main><footer><nav aria-label="Privacy"><ul><li><a href="/privacy" data-consent-open>Privacy preferences</a></li><li><a href="/privacy" data-consent-opt-out>Do not sell or share my personal information</a></li></ul></nav></footer></html>`))
	})
	server := http.Server{Addr: "127.0.0.1:8080", Handler: mux, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 10 * time.Second, IdleTimeout: 60 * time.Second}
	log.Print("Consent example: http://localhost:8080 (memory-only receipt storage)")
	log.Fatal(server.ListenAndServe())
}
