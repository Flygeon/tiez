export function LegacyForm() {
  return (
    <div className="flex flex-col gap-2">
      <button type="submit">提交</button>
      <input name="title" />
      <select name="topic">
        <option value="a">A</option>
      </select>
      <textarea rows={4} />
      <hr />
      <progress value={40} max={100} />
      <table>
        <thead>
          <tr>
            <th scope="col">标题</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>正文</td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <td>合计</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
