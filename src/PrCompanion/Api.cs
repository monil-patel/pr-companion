using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace PrCompanion;

internal static class Api
{
    private static readonly HttpClient Client = new() { Timeout = TimeSpan.FromSeconds(45) };

    public static async Task<JsonDocument> GetAsync(string url, string token, bool github = false)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        Prepare(request, token, github);
        return await SendAsync(request);
    }

    public static async Task<(JsonDocument Document, List<string> Warnings)> GraphQlAsync(string url, string token, string query, object variables)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, url);
        Prepare(request, token, true);
        request.Content = JsonContent.Create(new { query, variables });
        var doc = await SendAsync(request);
        try { return (doc, GraphQlWarnings(doc.RootElement)); }
        catch { doc.Dispose(); throw; }
    }

    internal static List<string> GraphQlWarnings(JsonElement root)
    {
        var warnings = root.Array("errors").Select(e => e.Text("message", "Unknown GitHub error.")).ToList();
        if (!root.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Object)
        {
            throw new InvalidOperationException($"GitHub query failed: {string.Join("; ", warnings)}");
        }
        return warnings;
    }

    private static void Prepare(HttpRequestMessage request, string token, bool github)
    {
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        request.Headers.UserAgent.ParseAdd("PrCompanion/1.0");
        request.Headers.Accept.ParseAdd(github ? "application/vnd.github+json" : "application/json");
    }

    private static async Task<JsonDocument> SendAsync(HttpRequestMessage request)
    {
        HttpResponseMessage response;
        try { response = await Client.SendAsync(request); }
        catch (TaskCanceledException ex) { throw new TimeoutException($"{request.RequestUri!.Host} did not respond in time.", ex); }
        using (response)
        {
            if (!response.IsSuccessStatusCode)
                throw new HttpRequestException($"{request.RequestUri!.Host} returned HTTP {(int)response.StatusCode} ({response.ReasonPhrase}).");
            return await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync());
        }
    }
}

internal static class JsonHelpers
{
    public static string Text(this JsonElement value, string name, string fallback = "") =>
        value.ValueKind == JsonValueKind.Object && value.TryGetProperty(name, out var item) && item.ValueKind == JsonValueKind.String ? item.GetString() ?? fallback : fallback;
    public static bool Flag(this JsonElement value, string name) =>
        value.ValueKind == JsonValueKind.Object && value.TryGetProperty(name, out var item) && item.ValueKind == JsonValueKind.True;
    public static int Number(this JsonElement value, string name) =>
        value.ValueKind == JsonValueKind.Object && value.TryGetProperty(name, out var item) && item.ValueKind == JsonValueKind.Number && item.TryGetInt32(out var number) ? number : 0;
    public static IEnumerable<JsonElement> Array(this JsonElement value, string name) =>
        value.ValueKind == JsonValueKind.Object && value.TryGetProperty(name, out var item) && item.ValueKind == JsonValueKind.Array ? item.EnumerateArray().ToArray() : [];
}
