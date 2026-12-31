// Only a comment, no new wording.
export default function Page({ total }) {
  return (
    <main className="p-4">
      <h1>Checkout</h1>
      <input placeholder="Full name" />
      <button>Complete purchase</button>
      <small>You will not be charged {total} today</small>
    </main>
  );
}
